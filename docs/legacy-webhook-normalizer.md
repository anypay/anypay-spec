# Legacy webhook normalizer

- **Spec version:** 0.2.0 (draft)
- **Issue:** [#15](https://github.com/anypay/anypay-spec/issues/15)
- **Status:** draft. Decisions D3 and D-1 to D-6 are approved ([decisions.md](decisions.md)). Each mapping
  that rests on one is tagged with it, in this spec and in each vector's `depends_on` (see [Decisions](#decisions)).
- **Changes in 0.2.0:** `invoice.external_id` is mapped, the `payment.reverted` topic is mapped (D-5), and
  `account_id`/`app_id` fall back to the invoice row.
- **Reference implementation:** [`tools/normalizer-lib.mjs`](../tools/normalizer-lib.mjs) (no dependencies) and the
  CLI [`tools/normalize-legacy.mjs`](../tools/normalize-legacy.mjs).
- **Vectors:** [`vectors/normalizer/`](../vectors/normalizer/), one file per case, run by `npm run events:test`.

Today the Anypay server sends messages that do not match the v1 CloudEvents data schemas in `events/schemas/`. Every
client library (TypeScript, Python, Go, Rust, PHP) ships the same normalizer, so a merchant receiver sees only the
canonical v1 data, whatever the server sent. The normalizer is parse and normalize only. It never calls the server,
and it never repairs data it does not understand. It stays in the clients until the legacy-format cutoff (issue 013).
After the cutoff the server emits canonical CloudEvents and the normalizer only takes the first branch below.

The key words MUST, MUST NOT, SHOULD and MAY are used as in RFC 2119.

## Interface

```text
normalize(input: JSON value) -> Result

Result =
  | { kind: "event",     type, source, subject, dataschema, data }
  | { kind: "canonical", event }
  | { kind: "raw",       reason, topic?, raw }
  | { kind: "error",     code, message }
```

- `input` is the parsed JSON body of one webhook POST, or one WebSocket or bus message.
- `kind: "event"` carries everything an envelope needs except `id` and `time`, which no legacy message has. A
  client that builds a full CloudEvent sets `specversion` `1.0`, `datacontenttype` `application/json`, its own
  unique `id` and `time` (the delivery time), and copies the five fields. The vectors do not compare `id` or `time`.
- `kind: "raw"` returns the input unchanged in `raw`, for the caller to handle or ignore. `raw` can contain secrets
  and personal data (see [Flat invoice row](#2-flat-invoice-row)), so clients MUST NOT log it by default.
- `kind: "error"` means the input has a known shape but cannot be normalized. `code` is one of the
  [error codes](#error-codes). `message` is free text and is not compared by the vectors.
- The normalizer MUST NOT change its input.

## Detecting the input shape

The normalizer checks the input against these shapes, in this order, and takes the first one that matches.

| # | Shape | Test | Result |
| --- | --- | --- | --- |
| 0 | Not a JSON object | an array, string, number, boolean or null | error `unrecognized-shape` |
| 1 | Canonical CloudEvent | has `specversion` | `{kind: "canonical", event: input}` |
| 2 | Typed `{topic, payload}` | `topic` is a string and `payload` is present | see [Typed messages](#1-typed-topic-payload) |
| 3 | Flat invoice row | no `topic`, `uid` is a string and `status` is a string | see [Flat invoice row](#2-flat-invoice-row) |
| 4 | Anything else | | error `unrecognized-shape` |

### 1. Typed `{topic, payload}`

The server sends this shape from `WebhookServer` (`src/webhooks/server.ts`), from `createAndSendWebhook`
(`src/lib/webhooks.ts`) and on the WebSocket (see
[the inventory](inventory/anypay-server-events.md#how-events-move-today)).

1. **Nested envelope.** If `payload` is an object with `payload.topic` equal to `topic` and a `payload.payload`,
   replace `payload` with `payload.payload`. Do this once only. This undoes the double publish in
   `src/lib/amqp.ts:89`, where the bus copy is `{topic, payload: {topic, payload}}`. **UNCERTAIN**: not yet confirmed
   with a live capture.
2. **Topic lookup.** Look up the registry entry whose `legacy_topic` equals `topic`. If there is none, return
   `{kind: "raw", reason: "unknown-topic", topic, raw: input}`. The output `type` and `source` come from that entry,
   and `dataschema` is `schema_base_url` plus its `schema`. Clients MUST NOT build the type from the topic text,
   because the registry decides the type name.
3. **Untyped payload.** If `payload` is not an object, or has no `invoice` object, return
   `{kind: "raw", reason: "untyped-payload", topic, raw: input}`. The server also publishes raw database rows under
   core topics (for example `payment.confirmed` from `lib/confirmations.ts:107` and `lib/blockcypher.ts:182`), and
   these are not forced into the schema.
4. **Map the fields** with the [field mapping](#field-mapping), then [validate](#validation).

Topics registered today:

| Legacy topic | Event type |
| --- | --- |
| `invoice.created` | `com.anypayx.invoice.created.v1` |
| `invoice.paid` | `com.anypayx.invoice.paid.v1` |
| `invoice.cancelled` | `com.anypayx.invoice.cancelled.v1` |
| `payment.confirming` | `com.anypayx.payment.confirming.v1` |
| `payment.confirmed` | `com.anypayx.payment.confirmed.v1` |
| `payment.failed` | `com.anypayx.payment.failed.v1` (deprecated by D-5, still mapped) |
| `payment.reverted` | `com.anypayx.payment.reverted.v1` |

Every other topic passes through raw. This includes `price.updated` and the WebSocket control messages, even after
they get a v1 schema. A topic is mapped only when its registry entry has a `legacy_topic` and
this spec has a row for it in the [field mapping](#field-mapping), with vectors, in the same PR.

### 2. Flat invoice row

`sendWebhookForInvoice` and `attemptWebhook` (`src/lib/webhooks.ts`) POST the whole `invoices` database row to
`invoice.webhook_url`. This is the body the WooCommerce plugin reads today. The row's `status` picks the event:

| Row `status` | Legacy topic used | `payment.status` set to | Depends on |
| --- | --- | --- | --- |
| `paid` | `invoice.paid` | `paid` (as `completePayment` sends it) | D-4 |
| `confirming` | `payment.confirming` | `confirming` | |
| `cancelled` | `invoice.cancelled` | (no payment) | |
| any other value | none: `{kind: "raw", reason: "unmapped-status", raw: input}` | | D-4, D-5 |

`unpaid` passes through raw on purpose: a flat row with status `unpaid` can be a new invoice or a reverted payment,
and the row does not say which. (`revertPayment` sends no flat webhook today, so a reverted payment reaches clients
only as `payment.reverted`.) `underpaid`, `overpaid`, `expired` and any status added later also pass through raw.

The row is first rewritten into a typed payload, then mapped like a typed message:

| Typed payload field | From the row | Notes |
| --- | --- | --- |
| `invoice.uid` | `uid` | |
| `invoice.status` | `status` | |
| `invoice.external_id` | `external_id` | Omitted when null or `""`. |
| `payment.chain` | `chain`, else `currency` | Older rows have no `chain` column. **UNCERTAIN** for tokens on older rows. |
| `payment.currency` | `currency` | |
| `payment.txid` | `txid`, else `hash` | D-1 |
| `payment.status` | from the table above | D-4 |
| `account_id`, `app_id` | `account_id`, `app_id` | Omitted when null. |

Every other column is dropped. This includes `secret`, `access_token`, `email`, `headers` and `webhook_url`, which
must never be part of a public contract, and `amount`, `denomination_amount`, `denomination_currency`,
`output_hash` and `invoice_amount_paid`, which have no field in the v1 schemas (see [Gaps](#gaps)).

## Field mapping

The normalizer builds `data` only from these fields. Any other field is dropped, so the output is the same for every
server version that sends the input. A field that is absent or `null` in the input is left out of the output.

| Canonical field | Legacy source | Rule | Event types | Depends on |
| --- | --- | --- | --- | --- |
| `invoice.uid` | `invoice.uid` | copy | all | |
| `invoice.status` | `invoice.status` | copy, never rewritten, except `payment.reverted` (below) | all | D-4, D-5 |
| `invoice.external_id` | `invoice.external_id` | copy; omitted when `""` | all | |
| `invoice.quote.amount` | `invoice.quote.amount`, else `invoice.quote.value` | [decimal](#decimals) | `invoice.created` | D3, D-2, D-3 |
| `invoice.quote.currency` | `invoice.quote.currency` | copy | `invoice.created` | |
| `payment.chain` | `payment.chain` | copy | `invoice.paid`, `payment.*` | |
| `payment.currency` | `payment.currency` | copy | `invoice.paid`, `payment.*` | |
| `payment.txid` | `payment.txid`, else `payment.hash` | copy | `invoice.paid`, `payment.*` | D-1 |
| `payment.status` | `payment.status` | copy, never rewritten | `invoice.paid`, `payment.*` | D-4 |
| `confirmation.hash` | `confirmation.hash` | copy (a block hash, not renamed) | `payment.confirmed` | |
| `confirmation.height` | `confirmation.height` | copy | `payment.confirmed` | |
| `account_id` | `account_id`, else `invoice.account_id` | copy | all | |
| `app_id` | `app_id`, else `invoice.app_id` | copy | all | |
| envelope `subject` | `invoice.uid` | copy | all | |

`payment.*` here means `payment.confirming`, `payment.confirmed`, `payment.failed` and `payment.reverted`.
`account_id` and `app_id` sit at the top of typed payloads; raw invoice rows (`payment.reverted`) carry them on the
invoice.

**Two names for one field.** For `quote.amount`/`quote.value` and `txid`/`hash`, the canonical name wins when only it
is present. If both are present with equal values, the output has the canonical name only. If both are present and
differ, the result is error `conflicting-fields`. The normalizer does not guess which one is right.

**Statuses are never rewritten.** If the server sends a status the v1 schema does not allow, validation fails. One
known case is `payment.confirmed` built from a stale invoice status of `confirming`
([inventory](inventory/anypay-server-events.md#paymentconfirmed)), which gives error `schema-invalid`. Rewriting it
to `paid` would hide a server bug from the merchant.

**The one exception: `payment.reverted`.** `revertPayment` (`src/lib/confirmations.ts:209-251`) reads the invoice
row, sets the invoice to `unpaid` and the payment to `failed`, re-reads only the payment, and then publishes
`{payment, invoice}`. The invoice row in the message is therefore always the copy from before the revert, with its
old status (`paid` or `confirming`) and `hash`. The event type itself means the invoice is unpaid again, so the
normalizer sets `invoice.status` to `unpaid` for this topic and copies every other field as usual. This is a fixed
property of the producer, not a guess.

`revertPayment` publishes with `rabbi`'s `publish(routingKey, body)`, so the AMQP message body is `{payment, invoice}`
with no `topic`. No webhook or WebSocket path forwards it today. A consumer that reads the bus passes
`{topic: <routing key>, payload: <body>}` to the normalizer, which is what vector 019 shows.

### Decimals

Money is a decimal string matching `^-?(0|[1-9][0-9]*)(\.[0-9]+)?$` (`common.v1.json#/$defs/Decimal`, D-3).

- A **string** that matches the pattern is copied as sent, including trailing zeros (`"0.010"` stays `"0.010"`).
  Any other string, such as `"1,000.00"`, `"1e5"` or `".5"`, gives error `bad-decimal`.
- A **JSON number** is written as the shortest decimal that reads back as the same IEEE 754 double (what JavaScript's
  `String(n)` and Python's `repr(n)` produce), with no exponent and no trailing `.0`: `3550.22` gives `"3550.22"`,
  `100` gives `"100"`, `1e-7` gives `"0.0000001"`, `-0` gives `"0"`.
- `NaN`, infinities, booleans and null give error `bad-decimal`.
- A client whose JSON parser can keep the number's source text (Go `json.Number`, Python
  `json.loads(parse_float=Decimal)`, PHP `JSON_BIGINT_AS_STRING`, Rust `serde_json` with `arbitrary_precision`) SHOULD
  use that text, which is exact. The vectors only use numbers whose shortest double form equals their source text, so
  both methods pass them.

## Validation

The normalizer MUST validate `data` against the JSON Schema at `dataschema` before it returns `kind: "event"`. If
validation fails, it returns error `schema-invalid`. A required field that is missing after mapping (for example a
paid flat row with no `hash`) also gives `schema-invalid`. A client that cannot run JSON Schema at runtime MUST check
the same rules in code and MUST pass the same vectors.

Deprecated types (`payment.failed`) are still produced and still validate; a client MAY warn when it sees one.

## Error codes

| Code | When |
| --- | --- |
| `unrecognized-shape` | The input is not a JSON object, or matches none of the shapes. |
| `bad-decimal` | A money field is not a decimal string or a finite number. |
| `conflicting-fields` | A canonical name and its legacy name are both present and differ. |
| `schema-invalid` | The mapped `data` fails the registered v1 schema. |

## Decisions

The normalizer follows these decisions, all approved by Steven on 2026-12-03 ([decisions.md](decisions.md)). The
vectors that rest on each one list it in `depends_on`, so a later change to a decision shows which vectors change
with it.

| Decision | What the normalizer does |
| --- | --- |
| D3, D-2: `amount`, not `value` | `quote.value` becomes `quote.amount`. |
| D-1: payment id is `txid` | `hash` becomes `txid`. `confirmation.hash` is a block hash and is not touched. |
| D-3: decimals are strings | Numbers become decimal strings ([Decimals](#decimals)). |
| D-4: `invoice.paid` means payment accepted, not settled | Statuses are copied. `invoice.paid` allows `invoice.status` `paid`/`confirming` and `payment.status` `confirming`/`confirmed`/`paid`. A paid flat row sets `payment.status` `paid`. Other flat statuses pass through raw. Settlement is `payment.confirmed`. |
| D-5: `payment.reverted` replaces `payment.failed` | `payment.reverted` is mapped. `payment.failed` is deprecated but still mapped, so old messages still normalize. Unpaid flat rows pass through raw. |
| D-6: schema host | `dataschema` is `schema_base_url` from the registry plus the schema file name. |

Event types use the `com.anypayx.` namespace. The normalizer reads type names from the registry, so a later rename
changes the registry and the vectors' `type` strings, not the normalizer.

## Gaps

These are recorded here and not solved in this version:

1. **`invoice_amount_paid`** is read by the WooCommerce plugin but does not exist in the server code. **UNCERTAIN**
   where it comes from. It is dropped.
2. **Unsigned webhooks.** Neither legacy format is signed. The normalizer does not authenticate anything. Receivers
   should re-fetch the invoice before acting on it (anypay-woocommerce issue 33).
3. **Duplicate deliveries.** The same occurrence can arrive as a flat row and as a typed message at the same
   `webhook_url`. Both normalize to the same `type` and `subject`. The normalizer does not de-duplicate.

## Conformance

A client conforms to this version when, for every file in `vectors/normalizer/` whose name starts with three digits:

- for `expected.kind` `event`, `canonical` or `raw`, its result is deep-equal to `expected`;
- for `expected.kind` `error`, its result has the same `kind` and `code`.

`vectors/normalizer/vector.schema.json` describes the vector files.
