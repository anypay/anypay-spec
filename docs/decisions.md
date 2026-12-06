# Spec decisions

The decisions the event contracts and the OpenAPI document are built on. Each one says what was decided, why, and
what it changes. Labels D-1 to D-6 come from the project briefing; D3 is Steven's own label.

All six were approved by Steven on 2026-12-03, when he accepted the recommended answers below. The wire-level
details for clients (U1 to U9 and the legacy formats) are in [wire-decisions.md](wire-decisions.md) and the
[legacy webhook normalizer](legacy-webhook-normalizer.md).

## Product principles

These are product-level principles, not wire decisions. Steven decided them on December 2, 2026, at about
11:45 PM America/Chicago (CT). The chain list and Lightning were refined later the same evening.

- **Non-custodial:** Anypay never holds funds. Funds always go directly from buyer to seller.
- **Hosted and self-hosted:** both options exist for developers. It is not either/or.
- **Multi-chain:** Anypay is open to other chains, not Bitcoin-only and not Bitcoin-first. Named chains include
  Ethereum, XRP, Solana, and whatever chains are getting volume. Lightning is equally important as on-chain
  Bitcoin, not a secondary option. Bitcoin regtest is one dev-sandbox feature; other chains' test networks are
  future work.

## P-1: hosted and self-hosted pricing

- **Decision:** Hosted pricing is H5. Hosted use is free up to $10,000 per month in processed
  volume. In any month above that, the H2-style plan applies: $25 per month including a $25 fee
  credit, then 0.8% of that month's completed live volume, billed separately (never taken in the
  payment transaction), with a $15 cap per payment. Self-hosted tools (the spec, CLI, SDKs, server,
  and the WooCommerce plugin) are S1: free and open source, with no feature gating. Paid support
  (S3) can be added later on request.
- **Rejected:** H4 (an in-transaction fee or payment split) because of legal and custody risk. S2
  (open core) and S4 (dual licensing or a paid commercial license), so the open-source project keeps
  its credibility with developers.
- **Why:** Anypay is 100% non-custodial, so no cut is taken from the payment flow. The free volume
  ceiling keeps developer adoption frictionless. The paid hosted tariff is competitive with
  Zaprite's $25 plus capped 1% and Request Network's 0.9%.
- **Effect:** No change to event schemas or the OpenAPI document. This is a product decision, not a
  wire decision. Months at or under $10,000 bill nothing; months above $10,000 are billed as H2 on
  the full month's volume, so the bill steps up just above the ceiling. That step-up should be
  confirmed before a public launch. This decision must not appear as a public pricing page on
  anypayx.com, or in a public post, until Steven approves a public launch.
- **Decided:** 2026-12-04, 1:10 PM America/Chicago. Steven delegated the pricing pick (t113u).

The labels H1–H5 and S1–S4 come from the internal pricing options analysis dated 2026-12-02.

| Id | Decision | Status |
| --- | --- | --- |
| P-1 | Hosted H5 (free to $10,000/month, then H2-style billed separately) and self-hosted S1 (free OSS; S3 support later on request) | Decided 2026-12-04 |
| D3 | Money field is `amount`, not `value`; canonical payment URI is `pay:?r={base}/r/{uid}` | Approved earlier |
| D-1 | The payment id is `txid` | Approved 2026-12-03 |
| D-2 | `quote.amount` replaces the server's `quote.value` | Approved 2026-12-03 |
| D-3 | Decimals are strings | Approved 2026-12-03 |
| D-4 | `invoice.paid` means "payment accepted", not "settled" | Approved 2026-12-03 |
| D-5 | `payment.reverted` replaces `payment.failed` | Approved 2026-12-03 |
| D-6 | Schemas live under `https://anypayx.com/docs/cloud-events-json-schemas/schemas/` | Approved 2026-12-03 |
| POST /r options | Clients send `options.webhook_url`, `redirect_url` and `memo` | Approved 2026-12-03 |

## Stability

With D-1 to D-4 settled, the five core types are `stable` from spec version 0.1.0:
`com.anypayx.invoice.created.v1`, `invoice.paid.v1`, `invoice.cancelled.v1`, `payment.confirming.v1` and
`payment.confirmed.v1`. Once a `v*` tag contains them, `npm run events:compat` blocks any breaking change to them;
a breaking change needs a `.v2` type. `payment.failed.v1` is `deprecated` (D-5). The eight server events added in
[#22](https://github.com/anypay/anypay-spec/pull/22) stay `draft` until their payloads are confirmed against a live
server, because the server does not emit those payload shapes yet.

## D3: `amount`, and the `pay:` URI

- **Decision:** money in requests and events is `amount`, never `value`. The canonical payment URI built by clients
  is `pay:?r={base}/r/{uid}`.
- **Why:** `amount` is what the server routes validate (`Joi` `amount`) and what every client already sends.
- **Effect:** the server's `quote.value` in events is accepted only by the legacy normalizer. The server's own
  `invoice.uri` may use a coin scheme (`bitcoin:`, `bitcoincash:`); see `vectors/uri/`.
- **Amended 2026-12-03:** D3 first said clients map `webhook_url` and `redirect_url` to the route's `webhook` and
  `redirect` on `POST /r`. The handler reads `webhook_url` and `redirect_url` and never reads the other two, so
  clients send `webhook_url`, `redirect_url` and `memo`. See "POST /r options" below.

## D-1: the payment id is `txid`

- **Decision:** every event names the payment's transaction id `payment.txid`.
- **Why:** the six zod schemas that actually emit typed events, the server README and the CLI all say `txid`. `hash`
  appears only in the old AsyncAPI file, anypay-sdk and the legacy flat invoice row. `txid` also avoids a clash
  with `confirmation.hash`, which is a block hash.
- **Effect:** schemas require `txid` and reject a payment that has only `hash`. The legacy normalizer renames `hash`
  to `txid`. The REST invoice still has `hash` (documented with `x-anypay-compat` in the OpenAPI).

## D-2: `quote.amount`

- **Decision:** `invoice.quote` is `{amount, currency}`.
- **Why:** follows D3. The server sends `quote.value` today.
- **Effect:** `quote.value` is accepted only by the legacy normalizer.

## D-3: decimals are strings

- **Decision:** every money amount in an event is a decimal string matching `^-?(0|[1-9][0-9]*)(\.[0-9]+)?$`
  (`common.v1.json#/$defs/Decimal`).
- **Why:** JSON numbers are binary floats in most clients and cannot carry 8-decimal (BTC) or 18-decimal (ETH, ERC-20)
  amounts safely. The client spec says money is never a float.
- **Effect:** schemas reject numbers and exponent notation. REST responses still send numbers today; clients parse
  them as decimals (`vectors/money/`). REST requests accept a decimal string or a number (`RequestAmount`).

## D-4: `invoice.paid` means "payment accepted"

- **Decision:** `com.anypayx.invoice.paid.v1` means the server accepted a payment transaction for the invoice. It
  does not mean the payment is settled. `com.anypayx.payment.confirmed.v1` is the settlement signal.
- **Allowed values in v1:** `invoice.status` is `paid` or `confirming`; `payment.status` is `confirming`, `confirmed`
  or `paid`.
- **Why:** the server emits all of those combinations (`completePayment` with `confirming=true` sets the invoice to
  `confirming` and still publishes `invoice.paid`). Tightening would make real server events invalid. A consumer that
  needs settlement waits for `payment.confirmed`.
- **Effect:** no schema change. A stricter meaning would need `com.anypayx.invoice.paid.v2`.

## D-5: `payment.reverted` replaces `payment.failed`

- **Decision:** `com.anypayx.payment.reverted.v1` is the event for an accepted payment that was reverted on chain.
  `com.anypayx.payment.failed.v1` is `deprecated`.
- **Why:** no server code publishes `payment.failed`; `revertPayment` publishes `payment.reverted`. Keeping the
  event that has a producer avoids a type nobody emits.
- **Effect:** `payment.failed` stays in the registry with `status: deprecated` and `"deprecated": true` in its
  schema, so existing consumers still validate. It is never removed and must not get new producers. The normalizer
  maps the server's `payment.reverted` topic.

## D-6: schema host

- **Decision:** `schema_base_url` is `https://anypayx.com/docs/cloud-events-json-schemas/schemas/`. Every schema
  `$id` and every envelope `dataschema` is that URL plus the file name.
- **Why:** Steven asked on 2026-12-01 for the schemas to be published at about that path on anypayx.com.
- **Effect:** no change to the files. Publishing the files at that URL is
  [#14](https://github.com/anypay/anypay-spec/issues/14).

## POST /r options

- **Decision:** clients send `options.webhook_url`, `options.redirect_url` and `options.memo` on `POST /r`.
- **Why:** `createPaymentRequest` and `createEmptyInvoice` read and store exactly those keys. The route schema's
  `options.webhook` and `options.redirect` are accepted and never stored.
- **Effect:** the OpenAPI documents `webhook` and `redirect` as deprecated. If the server's route schema is ever fixed,
  it must add these three keys, or the server's `stripUnknown: true` will drop them.

## Not labelled, recorded for reference

- The CloudEvents `source` stays `/anypay/api` (and `/anypay/prices`). It is a URI path, not a type namespace, so the
  `com.anypayx` naming rule does not apply to it.
- Every event type uses the `com.anypayx.` prefix, never `com.anypay.` or a bare `anypay.` (Steven, 2026-12-02).
  The type lint enforces it.
