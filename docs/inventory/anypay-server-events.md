# Anypay server event inventory

Inventory of every event the Anypay server (`anypay/anypay`) emits or consumes. Part of
[anypay-spec#5](https://github.com/anypay/anypay-spec/issues/5), and the evidence base for the v1 data schemas in
[`events/schemas/`](../../events/schemas) ([#4](https://github.com/anypay/anypay-spec/issues/4)).

- Source read: `anypay/anypay` `main` at commit `cc33554` (2026-12-02). Paths below are relative to that repo, as
  `file:line`. The server was only read, never changed.
- Method: every `log.info`/`log.error` call site (parsed, including multi-line calls), every AMQP `publish`/`publishEvent`,
  every `Actor` (rabbi consumer), every WebSocket and socket.io send/emit, the zod schemas in `src/webhooks/schemas`, the
  AsyncAPI document `spec/asyncapi.yml` and `src/webhooks/README.md`. Prisma/Sequelize hooks: none exist
  (`$use`, `$extends`, `beforeCreate`, `afterCreate`, `addHook` have no matches).
- Payload samples come from `src/webhooks/README.md`. Nothing was copied from `.env`, config files or the old
  `report.*.json` dumps. IDs such as account 1177 are the ones printed in that README.
- Fields marked **UNCERTAIN** could not be settled from code alone and need a live capture or Steven's decision.

## How events move today

1. **`log.info(topic, payload)` is the event bus.** `src/lib/log.ts:105-169` writes a row to the `events` table
   (`type`, `payload`, `account_id`, `invoice_uid`), publishes `events.created` (`log.ts:131`), publishes
   `{topic, payload}` to the AMQP exchange under the routing key `topic` (`log.ts:133`), and fans out to
   `accounts.<account_id>.events[.<topic>]` (`log.ts:137-144`), `apps.<app_id>.events[.<topic>]` (`:148-155`) and
   `invoices.<invoice_uid>.events[.<topic>]` (`:159-166`). Every `log.info` call in the server is therefore an event.
   `log.error` only writes an `events` row with `error: true` (`log.ts:171-190`); it publishes nothing. `log.debug` is
   console only.
2. **`publishEvent(routingKey, {topic, payload})`** (`src/lib/amqp.ts:87-109`) calls `log.info(routingKey, event)`
   first (`amqp.ts:89`), validates against a registered zod schema (`:91-93`), publishes to the routing key (`:97`) and to
   `apps.<id>.events[.<topic>]` and `accounts.<id>.events[.<topic>]` (`:99-107`). Because of step 1 the bus gets two
   messages for one occurrence, and the first one nests the envelope: `{topic: "invoice.created", payload: {topic:
   "invoice.created", payload: {...}}}`. **UNCERTAIN**: confirm with a live capture. The WebSocket gate in
   `websockets/session.ts:176` drops the nested one because it fails `validate()`.
3. **Webhook delivery** has three independent paths, and a merchant can receive more than one for the same occurrence:
   - *Typed `{topic, payload}`, per invoice:* `WebhookServer` (`src/webhooks/server.ts:91-134`) consumes the six topics
     from queues `webhooks.<topic>` (`:101-109`), rebuilds the payload from the database with the builders in
     `src/webhooks/schemas/*.ts` (`webhooks/builder.ts:42-54`, `:92-99`) and POSTs it to `invoice.webhook_url`
     (`server.ts:150-154`, `builder.ts:56-78`). Errors are only logged (`server.ts:158-163`), there is no retry.
   - *Typed, per account or app:* `createAndSendWebhook` (`src/lib/webhooks.ts:98-158`) validates against the same zod
     schemas, stores a `Webhooks` row per `appWebhooks`/`accountWebhooks` match and POSTs `webhook.payload`
     (`:162-240`). Only `payment.confirming` (`lib/pay/json_v2/protocol.ts:173`) and `payment.confirmed`
     (`lib/confirmations.ts:133`) call it.
   - *Legacy flat invoice row:* `sendWebhookForInvoice` (`webhooks.ts:243-290`) POSTs the whole `invoices` row as JSON
     (`webhooks.ts:251`) to `invoice.webhook_url`. Triggered from `lib/pay/index.ts:462`, `lib/blockcypher.ts:208`,
     `actors/webhooks/actor.ts:46`. `attemptWebhook` (`webhooks.ts:355-380`) does the same through `WebhookAttempts`.
     This is the format the WooCommerce plugin reads (`uid, status, hash, output_hash, invoice_amount_paid,
     external_id`). The row contains fields that must never be in a public contract (`secret`, `access_token`, `email`,
     `headers`), see the uncertain list.
4. **WebSocket delivery:** `websockets/session.ts` binds a per-session queue to `accounts.<id>.events` and
   `apps.<id>.events` (`:113-131`, `:196-198`) and forwards a message only if `validate({topic, payload})` passes
   (`:176-180`, `lib/webhooks.ts:59-86`), i.e. only the six core topics. `server/ws/plugin.ts` forwards the raw bus
   message for `invoices.<uid>.events`, `accounts.<id>.events` and `price.updated` with no filter (`:60-70`, `:97-105`,
   `:165-179`).

## Counts

| What | Count |
| --- | --- |
| Core invoice and payment event types (webhook topics, schemas in this repo) | 6 |
| Other AMQP routing keys published directly, excluding fan-out keys | 7 |
| `log.info` call sites (each is persisted and published) | 230 |
| Distinct literal `log.info` event names | 197 (plus 6 dynamic call sites) |
| `log.error` call sites (persisted only, `error: true`) | 122 |
| Distinct literal `log.error` event names | 94 (plus 1 dynamic call site) |
| WebSocket and socket.io message names (server to client, client to server) | 8 |
| wallet-bot AMQP schemas registered (no publisher found) | 9 |
| Blockbook in-process EventEmitter events | 10 |
| **Distinct event names overall** (union of the above, names that appear in more than one place counted once) | **316** |

Of the 197 literal `log.info` names, 36 are business events (sections
below) and 161 are diagnostics (appendix A): RPC call traces, broadcast results, server start-up lines and similar.
Diagnostics are registered only if a consumer needs them, which is deferred in [#5](https://github.com/anypay/anypay-spec/issues/5).

## Core invoice and payment events

All six share this wire shape on the bus, in webhooks and on the WebSocket: `{"topic": "<name>", "payload": {...}}`. The
canonical CloudEvents form puts `payload` into `data`, `topic` into `type` (`com.anypayx.<topic>.v1`) and the invoice uid
into `subject`. Producer for all six: the server, CloudEvents `source` `/anypay/api`.

Decisions recorded for [#4](https://github.com/anypay/anypay-spec/issues/4):

| Question | Server today | Canonical v1 | Why |
| --- | --- | --- | --- |
| Payment id name | `txid` in all six zod schemas and the README (`webhooks/schemas/*.ts`), `hash` in `spec/asyncapi.yml`, anypay-sdk and the legacy flat row | `txid` | Matches the code that actually emits typed events, the README and the CLI. `hash` is accepted only by the legacy normalizer ([#15](https://github.com/anypay/anypay-spec/issues/15)). Also avoids a clash with `confirmation.hash`, which is a block hash. |
| Quote key | `quote.value` (`InvoiceCreatedEvent.ts:30-33`, `lib/invoices.ts:256-259`), `quote.amount` in the AsyncAPI | `quote.amount` | Approved decision D3: `amount`, not `value`. The server key `value` is normalizer-only. |
| Decimal representation | JSON number: `Number(invoice.amount)` (`lib/invoices.ts:257`, `InvoiceCreatedEvent.ts:65`) | decimal string, `^-?(0\|[1-9][0-9]*)(\.[0-9]+)?$` | The client spec says money is a decimal and never a binary float. A JSON number loses precision for 8-decimal and 18-decimal assets. The normalizer converts the number to a string. |
| `account_id`, `app_id` | optional numbers | optional integers >= 1 | Same as the server. Internal ids, no personal data. |

### invoice.created

- Producer: `lib/invoices.ts:248-264` (`createInvoice`, `publishEvent` at `:264`). Zod: `webhooks/schemas/InvoiceCreatedEvent.ts:22-36`,
  registered at `lib/invoices.ts:28`. Builder for the typed webhook: `InvoiceCreatedEvent.ts:42-80`. CLI dry-run:
  `bin/webhooks.ts:57`.
- Consumers: `WebhookServer` (queue `webhooks.invoice.created`, `webhooks/server.ts:101-109`), account and app WebSocket
  sessions, `server/ws/plugin.ts` invoice and account sockets. External: merchant webhook receivers, anypay-sdk, anypay-cli.
- Payload today: `invoice.uid` string; `invoice.status` string matching `/unpaid/`; `invoice.quote.value` number;
  `invoice.quote.currency` string; `account_id` number, optional; `app_id` number, optional.
- **UNCERTAIN**: the bus copy uses `invoice.status` as stored (`lib/invoices.ts:255`), the builder hard-codes `unpaid`
  (`InvoiceCreatedEvent.ts:63`). The zod pattern is unanchored. v1 pins `unpaid`.

### invoice.paid

- Producers: `lib/pay/index.ts:444-460` (`completePayment`, typed). `lib/blockcypher.ts:204` publishes the same routing key
  with a raw `invoices` row instead (`publishAMQP('invoice.paid', invoice)`), which is a different shape. Zod:
  `InvoicePaidEvent.ts:22-38`, registered at `lib/blockcypher.ts:158`. Builder: `InvoicePaidEvent.ts:44-91`.
- Consumers: `WebhookServer`, WebSocket sessions, and five actors on routing key `invoice.paid`
  (`actors/refunds/actor.ts:38`, `actors/webhooks/actor.ts:35`, `actors/paid_webhooks/actor.ts:40`,
  `actors/invoice_paid_receipt_email/actor.ts:35`, `actors/republish-invoice-paid-to-account-id/actor.ts:39`). All five
  destructure `{ uid }` from the message (for example `refunds/actor.ts:46`), which matches the raw-row publish and does
  not match the typed `{topic, payload}` message.
- Payload today: `invoice.uid` string; `invoice.status` string matching `/paid/`; `payment.chain` string;
  `payment.currency` string; `payment.txid` string; `payment.status` string; optional `account_id`, `app_id`.
- **UNCERTAIN**: `completePayment(..., confirming=true)` sets the invoice to `confirming` (`lib/pay/index.ts:431`) and then
  emits `invoice.paid` with that status and a hard-coded `payment.status: 'paid'` (`:451`, `:457`). The builder emits
  `paid` and the payment row status (default `confirming`, `prisma/schema.prisma` `payments.status`). The README sample
  shows `invoice.status: paid` with `payment.status: confirming`; the AsyncAPI shows `confirmed`. v1 therefore allows
  `invoice.status` in `paid | confirming` and `payment.status` in `confirming | confirmed | paid`. Tighten once Steven
  decides whether `invoice.paid` means settled.
- **UNCERTAIN**: the unanchored `/paid/` regex also matches `unpaid`.

### invoice.cancelled

- Producer: `lib/invoices.ts:105-115` (`cancelInvoice`, only for status `unpaid`, `:90`). Zod:
  `InvoiceCancelledEvent.ts:22-32`, registered at `lib/invoices.ts:86`. Builder: `InvoiceCancelledEvent.ts:38-69`.
- Consumers: as for `invoice.created`.
- Payload today: `invoice.uid` string; `invoice.status` string matching `/cancelled/`; optional `account_id`, `app_id`.

### payment.confirming

- Producers: `lib/pay/json_v2/protocol.ts:153-173` (builds the typed payload and calls `createAndSendWebhook`; only when
  `REQUIRE_BTC_CONFIRMATIONS` is set and the currency is BTC, `:148`). `lib/pay/index.ts:373-375`
  (`handleUnconfirmedPayment`) logs and publishes the raw `payments` row under the same key, which is not the typed shape.
  Zod: `PaymentConfirmingEvent.ts:22-37`, registered at `lib/pay/index.ts:322`. Builder: `PaymentConfirmingEvent.ts:44-91`.
- Consumers: `WebhookServer`, WebSocket sessions, account and app webhooks via `createAndSendWebhook`.
- Payload today: `invoice.uid` string; `invoice.status` string matching `/confirming/`; `payment.chain`, `payment.currency`,
  `payment.txid` strings; `payment.status` string matching `/confirming/`; optional `account_id`, `app_id`.
- **UNCERTAIN**: the builder takes `account_id` from the payment row (`PaymentConfirmingEvent.ts:82-84`), every other
  builder takes it from the invoice. For EVM and similar chains the server logs `payment.confirming` at
  `protocol.ts:179` but emits `invoice.paid` through `completePayment(..., true)`; no typed `payment.confirming` is
  published on that path.

### payment.confirmed

- Producers: `lib/confirmations.ts:107` (raw `payments` row under the key), `:111-133` (typed webhook through
  `createAndSendWebhook`), `lib/blockcypher.ts:182` (raw row again). Zod: `PaymentConfirmedEvent.ts:22-42`. Builder:
  `PaymentConfirmedEvent.ts:48-104`.
- Consumers: `WebhookServer`, WebSocket sessions, account and app webhooks.
- Payload today: `invoice.uid` string; `invoice.status` string matching `/paid/`; `payment.chain`, `payment.currency`,
  `payment.txid` strings; `payment.status` matching `/confirmed/`; `confirmation.hash` string (block hash);
  `confirmation.height` number; optional `account_id`, `app_id`.
- **UNCERTAIN, likely server bug**: `confirmPayment` reads the invoice at `confirmations.ts:94`, updates its status to
  `paid` at `:99-104`, then builds the webhook from the stale `invoice.status` (`:122-125`), which is `confirming`. The
  zod pattern `/paid/` would reject that and `createAndSendWebhook` would throw at `webhooks.ts:106`. Needs a live check.
- **UNCERTAIN**: `confirmation.hash` and `height` are `String(...)`/`Number(...)` of nullable columns in the builder
  (`PaymentConfirmedEvent.ts:89-90`), so an unconfirmed payment would yield `"null"` and `0`.

### payment.failed

- Producers: none. The schema is registered (`lib/confirmations.ts:199`) and the builder and topic list include it
  (`webhooks/builder.ts:98`, `webhooks/server.ts:85`), but no code publishes the key `payment.failed`.
  `revertPayment` (`confirmations.ts:209-251`) sets the payment to `failed` and the invoice back to `unpaid` and publishes
  `payment.reverted` with `{payment, invoice}` (raw rows) instead. Zod: `PaymentFailedEvent.ts:22-38`. CLI dry-run:
  `bin/webhooks.ts:215-226`.
- Payload today: `invoice.uid` string; `invoice.status` matching `/unpaid/`; `payment.chain`, `payment.currency`,
  `payment.txid` strings; `payment.status` matching `/failed/`; optional `account_id`, `app_id`.
- Registered as `draft` with a note that no producer exists. A follow-up should either emit it from `revertPayment` or
  deprecate it in favour of a `payment.reverted` schema.

## Other bus events with a real producer

| Name | Producer | Payload today | Consumers | Notes |
| --- | --- | --- | --- | --- |
| `payment.reverted` | `lib/confirmations.ts:247` | `{payment, invoice}`: full `payments` and `invoices` rows | none found | Rows include `txhex`, `tx_key` and the invoice `secret`, `access_token`, `email`, `headers`. Registered with a purpose-built payload as `com.anypayx.payment.reverted.v1`. |
| `price.updated` | `lib/prices/index.ts:195-198` via `publishEvent` | `{topic, payload: prices row}`: `id`, `currency`, `value`, `base_currency`, `createdAt`, `updatedAt`, `source`, `change_24hr` | `server/ws/plugin.ts:97-105` (`prices.subscribe`) | `value` is a Prisma Decimal, serialized as a string by `JSON.stringify`. **UNCERTAIN** (confirm live). Registered as `com.anypayx.price.updated.v1`. |
| `events.created` | `lib/log.ts:131` | the `events` row | consumer listens on `event.created` (singular), `actors/webhooks-events/actor.ts:35` | Routing key mismatch: nothing consumes what is published. **UNCERTAIN** whether the actor is deployed. |
| `blockcypher.webhook.received` | `server/v1/handlers/blockcypher_webhooks.ts:32-34` | raw BlockCypher webhook body | none found | Third-party payload, defer. |
| `bip70.payments.<currency>` | `server/payment_requests/handlers/bip70_payment_requests.ts:98` (`channel.publish('anypay', ...)`) | decoded BIP70 `Payment` message | none found | Different exchange (`anypay`). Defer. |
| `accounts.<id>.invoice.paid`, `accounts.<id>.invoicepaid` | `actors/republish-invoice-paid-to-account-id/actor.ts:52-58` | raw `invoices` row / the original message | none found | Republish of `invoice.paid`, superseded by `accounts.<id>.events`. Not an event type. |
| `invoice:paid` (colon) | none found | n/a | `actors/detect_fees/actor.ts:41`, `actors/payment_push_notification/actor.ts:35`, `actors/invoice_paid_receipt_email/actor.ts:56` | Consumers wait on a key nobody publishes, and expect the uid as the message body. Dead consumers. |

## Business events from `log.info`

These are persisted to the `events` table and published under their own name by `log.info`. Fields are what the call site
passes. A Prisma row means the whole row. **PII** marks personal data that the spec must not carry; the CloudEvents
`actor` extension replaces it.

| Name | Where | Payload fields | Flags |
| --- | --- | --- | --- |
| `updated crypto prices` | `bin/prices.ts:39` | none | Job completion, `bin/prices.ts:39`. Candidate `com.anypayx.prices.refreshed.v1` |
| `updated usd prices` | `bin/prices.ts:61` | none | Job completion, `bin/prices.ts:61` |
| `events.listAccountEvents` | `lib/events.ts:143` | `query` | Read trace, not a domain event. Deferred |
| `address.set` | `lib/core.ts:123` | Prisma `addresses` row: `id`, `account_id`, `currency`, `chain`, `value` (the address), `paymail`, `view_key`, `locked`, `nonce`, `price_scalar`, `note` | `view_key` is a secret for XMR |
| `address.removed` | `lib/core.ts:157`, `lib/addresses.ts:209` | Prisma `addresses` row (as `address.set`) | `view_key` is a secret for XMR |
| `account.quote.set` | `lib/core.ts:172` | `account_id`, `currency` | none |
| `accounts.unlink` | `lib/linked_accounts.ts:111` | `account_id`, `account_link_id` | none |
| `pay.request.created` | `lib/payment_requests.ts:155`, `server/payment_requests/handlers/payment_requests.ts:148` | Prisma `paymentRequests` row: `id`, `app_id`, `template`, `status`, `invoice_uid` | none |
| `paymentrequest.created` | `lib/invoices.ts:246` | Prisma `paymentRequests` row (as above) | Same occurrence as invoice creation |
| `Payment confirmed` | `lib/confirmations.ts:314` | `txid` | Free-text name, `lib/confirmations.ts:314` |
| `webhook.publish` | `lib/webhooks.ts:90` | `topic`, `payload` | Duplicates the typed event |
| `webhook.sent` | `lib/webhooks.ts:195` | `Object.create({...webhook})` | **UNCERTAIN**: the object has no own properties, so JSON has none; `delete` calls on it are no-ops |
| `webhook.failed` | `lib/webhooks.ts:233` | `Object.create({...webhook})` (same) | **UNCERTAIN**, same as `webhook.sent` |
| `account.settings.update` | `lib/settings.ts:37` | `account_id`, `key`, `value` | none |
| `account.denomination.set` | `lib/settings.ts:87` | `account_id`, `denomination` | none |
| `wallet.detected` | `lib/pay/index.ts:85` | `wallet`, `invoice_uid` | none |
| `payment.confirming` | `lib/pay/index.ts:373`, `lib/pay/json_v2/protocol.ts:153` +1 more | Prisma `payments` row: `txid`, `txhex`, `currency`, `chain`, `invoice_uid`, `account_id`, `tx_key`, `status`, ... | Raw row, not the typed event. `txhex` and `tx_key` must not be public |
| `payment.confirmed` | `lib/pay/json_v2/protocol.ts:185` | `paymentRecord` (payments row) | Raw row, `json_v2/protocol.ts:185` |
| `payment.completed` | `lib/pay/json_v2/protocol.ts:191` | `paymentRecord` (payments row) | `json_v2/protocol.ts:191`. No typed counterpart |
| `payment.verified` | `lib/plugins/erc20.ts:183` | `paymentOption`, `txid`, `txhex` | ERC20 verify, `lib/plugins/erc20.ts:183` |
| `account.register` | `lib/accounts/registration.ts:27` | `email` | PII: raw email |
| `account.created` | `lib/accounts/registration.ts:62` | `id` number, `email` | PII: raw email |
| `account.login.notfound` | `lib/accounts/registration.ts:132` | `email` | PII: raw email |
| `account.login.error.password` | `lib/accounts/registration.ts:143` | `email` | PII: raw email |
| `account.login` | `lib/accounts/registration.ts:149` | `account_id` number | none |
| `account.updated` | `lib/accounts/index.ts:40` | Prisma `accounts` row | Row includes `password_hash` and other private columns. **UNCERTAIN** |
| `prices.cron.start` | `lib/prices/cron.ts:31` | none | Cron start, `lib/prices/cron.ts:31` |
| `wallet-bot.created` | `apps/wallet-bot/index.ts:378` | wallet bot record | `apps/wallet-bot/index.ts:378` |
| `payment.confirmation` | `plugins/xmr/index.ts:342` | XMR: `confirmation_height`, `confirmation_date`, ... | `plugins/xmr/index.ts:342` |
| `payment.unconfirmed` | `plugins/xmr/index.ts:358` | XMR payment fields | `plugins/xmr/index.ts:358` |
| `refund.paid` | `actors/refunds/actor.ts:78` | refund row plus `account_id`, `invoice_uid` (original invoice) | none |
| `Manual invoice confirmation requested` | `server/routes/invoices/confirm.ts:28` | `uid` | `server/routes/invoices/confirm.ts:28` |
| `user.login` | `server/v0/handlers/access_tokens.ts:53` | `payload.ip`, `payload.token` (access token uid), `account_id` | Secret: access token uid. PII: IP |
| `address.update` | `server/v0/handlers/addresses.ts:95`, `server/v0/handlers/addresses.ts:141` | changeset: `account_id`, `currency`, `chain`, `address`, `view_key`, `paymail` | `view_key` is a secret for XMR |
| `bip70.${payment_option.currency}.payment.completed` | `server/payment_requests/handlers/bip70_payment_requests.ts:203` | `paymentRecord` | BIP70 completion, `bip70_payment_requests.ts:203` |
| `blockcypher.webhook.received` | `server/v1/handlers/blockcypher_webhooks.ts:32` | raw webhook body | Also published, see above |

### Registered from this section

Eight server events are registered as `draft` with purpose-built payloads that drop every secret and personal field of
the server row. Each schema also rejects those field names (`propertyNames`), so a producer that forwards the raw row
fails validation.

| Server name | Registered type | Dropped from the server payload |
| --- | --- | --- |
| `price.updated` | `com.anypayx.price.updated.v1` (source `/anypay/prices`) | row `id`, `createdAt` |
| `payment.reverted` | `com.anypayx.payment.reverted.v1` | `txhex`, `tx_key`, `txjson`, `ip_address`; invoice `secret`, `access_token`, `email`, `headers` |
| `address.set` | `com.anypayx.address.set.v1` | `view_key`, `paymail`, `note`, row ids |
| `address.removed` | `com.anypayx.address.removed.v1` | everything except account, chain and currency |
| `account.created` | `com.anypayx.account.created.v1` | `email` |
| `refund.paid` | `com.anypayx.refund.paid.v1` | refund destination `address` |
| `webhook.sent` | `com.anypayx.webhook.sent.v1` | `url`, `payload`, `response_body`, `error` |
| `webhook.failed` | `com.anypayx.webhook.failed.v1` | `url`, `payload`, `response_body`, `error` |

Defaults chosen while decisions are pending, to confirm with Steven:

- `payment.reverted` and `payment.failed` describe the same occurrence. Both stay `draft`; the server emits only
  `payment.reverted`.
- `price.updated` `value` is documented as units of `currency` per one `base_currency`. **UNCERTAIN**: confirm live.
- `webhook.sent` and `webhook.failed` are designed from the `Webhooks` table because today's payload serializes to `{}`.

Not registered, with the reason:

- `account.register`, `account.login*`, `user.login`: security and audit traces that carry email, IP or token ids.
- `account.updated`: full row including `password_hash`; no consumer.
- `account.settings.update`, `account.denomination.set`, `account.quote.set`, `accounts.unlink`: no consumer yet.
- `pay.request.created`, `paymentrequest.created`, `webhook.publish`, `payment.completed`, `payment.verified`,
  `bip70.*.payment.completed`: duplicates of a registered invoice or payment event.
- `wallet.detected`, `Payment confirmed`, `Manual invoice confirmation requested`, `prices.cron.start`,
  `updated crypto prices`, `updated usd prices`, `events.listAccountEvents`: diagnostics or job traces.
- `payment.confirmation`, `payment.unconfirmed` (XMR plugin), `wallet-bot.*`: no server publisher in the main path;
  wallet-bot is deferred to the walletbot inventory.

## WebSocket messages

Two servers speak `{topic, payload}` over WebSocket. Client to server messages are listed too.

| Message | Direction | Where | Payload | Notes |
| --- | --- | --- | --- | --- |
| `websocket.connected` | server to client | `websockets/session.ts:156-162`, `apps/wallet-bot/server/websockets/session.ts:52` | `{uid}` session uuid | Not in the AsyncAPI. |
| `websocket.authenticated` | server to client | `websockets/server.ts:88-91` | `{topic, data: {account_id, app_id}}` | Uses `data`, not `payload`. **UNCERTAIN** whether clients rely on it. |
| `error` | server to client | `websockets/session.ts:215`, `apps/wallet-bot/server/websockets/session.ts:91` | `{topic: 'error', payload: <message string>}` | |
| `invoice.subscribe` | client to server | `server/ws/plugin.ts:204-206` | `{type: 'invoice.subscribe', payload: {uid}}` | Uses `type`, not `topic`. |
| `prices.subscribe` | client to server | `server/ws/plugin.ts:208-210` | `{type: 'prices.subscribe'}` | Uses `type`. |
| the six core topics, `price.updated` | server to client | `websockets/session.ts:176-180`, `server/ws/plugin.ts:68,104,177` | as above | See "How events move today". |

Two WebSocket endpoints exist: `websockets/server.ts` (token via `Authorization: Bearer` or `?token=`) and
`server/ws/plugin.ts` (header `anypay-invoice-uid` or `anypay-access-token`). The AsyncAPI documents neither connection
protocol.

## wallet-bot events

`apps/wallet-bot/server/websockets/subscriptions.ts:8-67` registers zod schemas for nine AMQP topics on the exchange
`anypay.walletbot`: `wallet-bot.connected`, `wallet-bot.disconnected`, `wallet-bot.invoice.created`,
`wallet-bot.invoice.cancelled`, `wallet-bot.invoice.paid`, `wallet-bot.invoice.updated`, `wallet-bot.address.updated`,
`wallet-bot.address.removed`, `wallet-bot.address.balance.updated` (fields `uid`, `status`, `created_at`/`updated_at`,
`chain`, `currency`, `address`, `value`, `timestamp`; `session_uid`, `walletbot_id`, `account_id`). The only publisher
function is `apps/wallet-bot/amqp.ts:17-44`, and **no call to it was found** in the server, so these are defined but
never emitted from this repo. The planned list in `apps/wallet-bot/index.ts:34-56` also names `wallet-bot.activated`,
`wallet-bot.deactivated`, `wallet-bot.authenticated`, `wallet-bot.status.online`, `wallet-bot.status.offline`,
`wallet-bot.balance.update`, `wallet-bot.address.update` and `wallet-bot.address.remove` as comments only.
The wallet-bot socket.io server emits `authenticated` (`apps/wallet-bot/plugin.ts:77`), `authentication.error`
(`auth.ts:39`) and `error` (`socket.io/handlers/addresses.ts:64`), and forwards queue messages as `type`/`payload`
(`socket.io/amqp_queue_socket_binding.ts:55-59`). The wallet-bot repo itself is out of scope here and is an open item
for [#5](https://github.com/anypay/anypay-spec/issues/5).

## Blockbook package

`packages/blockbook/src/client.ts` is an in-process `EventEmitter` client, not an event bus: `connected`,
`raw_message`, `error`, `websocket_error`, `disconnected`, `message`, `block` (`{hash, height}`), `blockTxids`
(`{block, txids}`), `reconnecting`, `reconnection_failed` (`client.ts:34-127`). Deferred: library internals.

## Routing keys and queues

| Routing key or pattern | Published by | Consumed by (queue) |
| --- | --- | --- |
| `invoice.created`, `invoice.paid`, `invoice.cancelled`, `payment.confirming`, `payment.confirmed`, `payment.failed` | see core events | `WebhookServer` (`webhooks.<topic>`, `webhooks/server.ts:101-109`) |
| `invoice.paid` | `lib/pay/index.ts:444`, `lib/blockcypher.ts:204` | `update_refund_paid`, `webhooks.invoice.tosend`, `webhooks.invoice.tosendpaid`, `send_invoice_paid_email_receipt`, `republish_invoice_paid_as_account_id_dev` |
| `accounts.<id>.events[.<topic>]` | `log.info`, `publishEvent`, `republishEventToRoutingKeys` (`lib/events.ts:156-178`) | WebSocket sessions (`websockets/session.ts:113-121`, `server/ws/plugin.ts:165-173`) |
| `apps.<id>.events[.<topic>]` | same | WebSocket sessions (`websockets/session.ts:123-131`) |
| `invoices.<uid>.events[.<topic>]` | `log.info` | `server/ws/plugin.ts:56-64` |
| `price.updated` | `lib/prices/index.ts:195` | `server/ws/plugin.ts:97-101` |
| `event.created` | nobody (publisher uses `events.created`) | `send_webhook_for_all_events` (`actors/webhooks-events/actor.ts:35`) |
| `invoice:paid` | nobody | `cache_fees_after_payment`, `payment_push_notification`, `send_first_invoice_paid_email` |

Exchange: `ANYPAY_AMQP_EXCHANGE`, type `direct` (`lib/amqp.ts:151`). wallet-bot uses `anypay.walletbot` and `wallet-bot`;
account republishing asserts a `topic` exchange `account_events` (`republish-invoice-paid-to-account-id/actor.ts:33`).

## Open questions and inconsistencies

1. Double publish of every `publishEvent` call with a nested envelope (`amqp.ts:89`). Confirm live.
2. `invoice.paid` shape differs by producer: typed (`lib/pay/index.ts:444`) versus raw invoice row (`lib/blockcypher.ts:204`);
   the five actors expect the raw row.
3. `payment.confirmed` webhook probably fails zod validation because of the stale invoice status (`confirmations.ts:122-125`).
4. `payment.failed` has a schema and a builder but no producer; `revertPayment` emits `payment.reverted`.
5. `events.created` is published and `event.created` is consumed.
6. `invoice.paid` `payment.status` is `paid` in code, `confirming` in the README, `confirmed` in the AsyncAPI.
7. `quote.value` (server) versus `quote.amount` (AsyncAPI): resolved to `amount` by D3. Number versus decimal string:
   resolved to string.
8. `hash` (AsyncAPI, anypay-sdk, WooCommerce) versus `txid` (zod, README, CLI): resolved to `txid`.
9. `log.info('account.register' ...)` and several others put raw emails into the `events` table and onto the bus.
10. `user.login` publishes the access token uid.
11. Legacy flat webhook and typed webhook are both POSTed to the same `invoice.webhook_url`. No signature on either
    (`secret` is stored on the invoice, no signing code was found).
12. The AsyncAPI (`spec/asyncapi.yml`) documents only the six topics, with `hash`, `quote.amount`, and no account or app ids.
13. Server-side `invoice_amount_paid`, read by the WooCommerce plugin from the flat row, does not exist in this repo
    (`rg invoice_amount_paid` has no matches). **UNCERTAIN** where it comes from.

## What is left for issue 5

- Inventory the other repos named in the issue: `anypay-rust`, `anypay-sdk`, `anypay-cli`, `prices-ts`, `prices-rs`,
  `walletbot`, `anypayx.com`, `anypay-woocommerce`, plus CI, release and deploy events.
- Candidates from the issue not yet evidenced in the server: WebSocket session opened/closed (`websocket.connection`,
  `websocket.close`, `websocket.client.connected`, `websocket.client.disconnected` exist but log the socket object),
  account logged in (carries email or token ids), wallet-bot address balance updated (schema only), client request
  failed, release cut, deploy finished.
- Done from the server: `price.updated`, `payment.reverted`, `address.set`, `address.removed`, `account.created`,
  `refund.paid`, `webhook.sent` and `webhook.failed` (see "Registered from this section").

## Appendix A: diagnostic `log.info` names

Persisted and published, but operational traces rather than domain events. Not registered. Up to three call sites
per name are shown.

| Name | Call sites | Payload expression (first call) |
| --- | --- | --- |
| `http.server.started` | `http_api_server.ts:33` | `this.server.info` |
| `webhooks.server.start` | `webhooks/server.ts:92` | `{ topics: this.topics, amqp: this.props.amqp }` |
| `webhooks.server.amqp.connected` | `webhooks/server.ts:97` | `` |
| `webhooks.server.amqp.channel.created` | `webhooks/server.ts:99` | `` |
| `account not found for email ${email}` | `bin/account.ts:190` | `` |
| `account found` | `bin/account.ts:194` | `account` |
| `account` | `bin/account.ts:252` | `account` |
| `generatepassword` | `bin/sudo.ts:42` | `{ password, password_hash }` |
| `hashpassword` | `bin/sudo.ts:62` | `{ password, password_hash }` |
| `Blockbook configuration not found, skipping initialization` | `bin/blockbook.ts:25`, `lib/blockbook.ts:15` | `` |
| `Confirmed payment for txid` | `bin/blockbook.ts:53`, `lib/blockbook.ts:41` | `{ txid: payment.txid, chain: payment.chain, currency: payment.currency` |
| `Blockbook client started successfully` | `bin/blockbook.ts:66`, `lib/blockbook.ts:54` | `` |
| `Starting Blockbook listener...` | `bin/blockbook.ts:101` | `{ url: config.get('BLOCKBOOK_WS_URL'), hasApiKey: Boolean(config.get('` |
| `Received SIGINT, shutting down...` | `bin/blockbook.ts:111` | `` |
| `Received SIGTERM, shutting down...` | `bin/blockbook.ts:117` | `` |
| `updating crypto prices` | `bin/prices.ts:34` | `` |
| `updating usd prices` | `bin/prices.ts:57` | `` |
| `nownodes.btc.sendRawTransaction` | `lib/nownodes.ts:67` | `{ currency, hex, trace}` |
| `nownodes.btc.sendRawTransaction.result` | `lib/nownodes.ts:79` | `{data, hex, currency, trace}` |
| `successfully set password reset email to ${email}` | `lib/password.ts:103` | `` |
| `pay.request.create` | `lib/payment_requests.ts:88`, `server/payment_requests/handlers/payment_requests.ts:72` | `{ template, options }` |
| `pay.request.create.template.valid` | `lib/payment_requests.ts:102`, `server/payment_requests/handlers/payment_requests.ts:84` | `template` |
| `chain.so.api.v2.send_tx` | `lib/chain_so.ts:73` | `{ currency, tx_hex, trace }` |
| `chain.so.api.v2.send_tx.response` | `lib/chain_so.ts:83` | `{ trace, data }` |
| `search` | `lib/search.ts:35`, `lib/search.ts:37` | `{ query, account_id: account.id }` |
| `Confirming payment` | `lib/confirmations.ts:64` | `{ paymentId: payment.id, confirmation }` |
| `Payment already confirmed` | `lib/confirmations.ts:69`, `lib/confirmations.ts:362` | `{ paymentId: payment.id }` |
| `Published payment.confirmed event` | `lib/confirmations.ts:108` | `` |
| `Sent confirmation webhook` | `lib/confirmations.ts:134` | `` |
| `Getting confirmation for txid` | `lib/confirmations.ts:147` | `{ txid }` |
| `Confirming payment by txid` | `lib/confirmations.ts:181` | `{ txid }` |
| `Reverting payment` | `lib/confirmations.ts:210` | `{ txid }` |
| `Published payment.reverted event` | `lib/confirmations.ts:248` | `` |
| `Listing unconfirmed payments` | `lib/confirmations.ts:262` | `{ chain, currency }` |
| `Starting confirmation monitoring process` | `lib/confirmations.ts:279` | `` |
| `Confirming invoice` | `lib/confirmations.ts:342` | `{ uid }` |
| `No payment found for invoice` | `lib/confirmations.ts:356` | `{ uid }` |
| `Invoice not ready for confirmation` | `lib/confirmations.ts:374` | `{ uid, status: invoice.status, hash: invoice.hash }` |
| `No confirmation found for invoice` | `lib/confirmations.ts:392` | `{ uid, txid: invoice.hash }` |
| `notify slack ${message}` | `lib/slack.ts:24`, `lib/rocketchat.ts:25` | `` |
| `blockchair.push.transaction.${coin}` | `lib/blockchair.ts:63` | `data` |
| `blockchair.getDecodedTransaction` | `lib/blockchair.ts:97` | `{ chain, txid }` |
| `blockchair.getDecodedTransaction.result` | `lib/blockchair.ts:101` | `{ chain, txid, data: data.data }` |
| `webhook.emptyPayload.updated` | `lib/webhooks.ts:285` | `webhook` |
| `password for email ${email} is correct` | `lib/account_login.ts:48` | `` |
| `validate sudo password` | `lib/auth.ts:34` | `` |
| `JWT keys not configured. Generating throwaway keys in memory (never use in production).` | `lib/jwt.ts:66` | `` |
| `jwt.generateAdminToken` | `lib/jwt.ts:104` | `{ payload, signOptions }` |
| `jwt.generateAccountToken` | `lib/jwt.ts:132` | `{ payload, signOptions }` |
| `jwt.verifyToken` | `lib/jwt.ts:150` | `{verifyOptions}` |
| `jwt.verifyToken.result` | `lib/jwt.ts:154` | `{verifyOptions, decoded}` |
| `blockcypher.publish` | `lib/blockcypher.ts:48` | `{ currency, hex, trace }` |
| `blockcypher.publish.response` | `lib/blockcypher.ts:58` | `{ trace, data }` |
| `blockcypher.getTransaction.response` | `lib/blockcypher.ts:152` | `data` |
| `merchants.getMerchantInfo` | `lib/merchants.ts:33` | `{ identifier }` |
| `bip70.${paymentOption.currency}.outputs` | `lib/pay/bip70.ts:112` | `{outputs}` |
| `payment.verify` | `lib/pay/index.ts:94`, `plugins/bch/index.ts:71` | `v` |
| `payment.verify.txoutputs` | `lib/pay/index.ts:126` | `txOutputs` |
| `output` | `lib/pay/index.ts:132`, `plugins/bch/index.ts:113` | `output` |
| `paymentrequest.build` | `lib/pay/index.ts:159` | `params` |
| `paymentrequest` | `lib/pay/index.ts:188` | `paymentRequest` |
| `verifyoutput` | `lib/pay/index.ts:299` | `{ outputs, targetAddress, targetAmount }` |
| `output.verified` | `lib/pay/index.ts:315` | `{ address: targetAddress, amount: targetAmount }` |
| `handleUnconfirmedPayment` | `lib/pay/index.ts:330` | `{invoice_uid, currency, transaction }` |
| `completePayment` | `lib/pay/index.ts:387` | `{invoice_uid, currency, transaction }` |
| `payment.submit` | `lib/pay/json_v2/protocol.ts:43` | `payment` |
| `pay.jsonv2.payment.error.currency_unsupported` | `lib/pay/json_v2/protocol.ts:64` | `{ invoice_uid, currency: payment.currency }` |
| `pay.jsonv2.${chain}.${payment.currency}.verifyPayment.failed` | `lib/pay/json_v2/protocol.ts:88` | `{ invoice_uid: invoice.uid, transaction, protocol: 'JSONV2' }` |
| `jsonv2.${payment.currency.toLowerCase()}.transaction.submit` | `lib/pay/json_v2/protocol.ts:97` | `{invoice_uid, transaction }` |
| `jsonv2.${payment.currency.toLowerCase()}.transaction.submit.response` | `lib/pay/json_v2/protocol.ts:144` | `{ invoice_uid, transaction, response }` |
| `pay.jsonv2.payment-options` | `lib/pay/json_v2/protocol.ts:420` | `Object.assign(options, { invoice_uid: invoice.uid, account_id: invoice` |
| `pay.jsonv2.payment-verification` | `lib/pay/json_v2/protocol.ts:531` | `Object.assign({ invoice_uid: invoice.uid, account_id: invoice.account_` |
| `pay.jsonv2.payment.submit.response` | `lib/pay/json_v2/protocol.ts:598` | `Object.assign(response, { invoice_uid: invoice.uid, account_id: invoic` |
| `pay.jsonv2.payment.error` | `lib/pay/json_v2/protocol.ts:610` | `Object.assign(options, { error: error.message, invoice_uid: invoice.ui` |
| `fetchERC20Transfer.result` | `lib/plugins/erc20.ts:169` | `{ parsed, full }` |
| `rabbi.system.start` | `lib/rabbi/system.ts:10` | `` |
| `accounts.findallwithtags.result` | `lib/accounts/index.ts:66` | `{ tags, account_ids: intersection }` |
| `wallet-bot.socket.io.connecting` | `apps/wallet-bot/plugin.ts:63` | `` |
| `wallet-bot.socket.io.authenticated` | `apps/wallet-bot/plugin.ts:75`, `apps/wallet-bot/auth.ts:33` | `{ walletBot }` |
| `wallet-bot.socket.io.sockets` | `apps/wallet-bot/plugin.ts:94`, `apps/wallet-bot/plugin.ts:98` | `{ count: sockets.length }` |
| `wallet-bot.socket.io.server.start` | `apps/wallet-bot/plugin.ts:382` | `` |
| `wallet-bot.socket.io.server.started` | `apps/wallet-bot/plugin.ts:386` | `server.info` |
| `wallet-bot.socket.io.authorization.bearer` | `apps/wallet-bot/auth.ts:29` | `{token}` |
| `wallet-bot.createInvoice` | `apps/wallet-bot/index.ts:108` | `{ template, options }` |
| `wallet-bot.createInvoice.result` | `apps/wallet-bot/index.ts:126` | `{ template, options, result }` |
| `wallet-bot.createPaymentRequest` | `apps/wallet-bot/index.ts:199` | `{ template, options }` |
| `wallet-bot.createPaymentRequest.result` | `apps/wallet-bot/index.ts:207` | `{ template, options }` |
| `wallet-bot.invoices.list` | `apps/wallet-bot/api/handlers/invoices.ts:90` | `query` |
| `wallet-bot.invoices.list.response` | `apps/wallet-bot/api/handlers/invoices.ts:98` | `` |
| `socket.io.client.connect` | `apps/wallet-bot/socket.io/client.ts:17` | `Object.assign(connectionOptions, { url })` |
| `socket.io.client.disconnect` | `apps/wallet-bot/socket.io/client.ts:71` | `socket` |
| `socket.io.client.close` | `apps/wallet-bot/socket.io/client.ts:78` | `socket` |
| `wallet-bot.websocket.handlers.inventory.balances` | `apps/wallet-bot/socket.io/handlers/inventory.balances.ts:19` | `balances` |
| `websocket.client.connected` | `apps/wallet-bot/server/websockets/server.ts:54`, `websockets/server.ts:93` | `{ uid: session.uid }` |
| `websocket.client.disconnected` | `apps/wallet-bot/server/websockets/session.ts:78`, `websockets/session.ts:201` | `{ uid: this.uid }` |
| `xmr.wallet.rpc.pool.call` | `plugins/xmr/wallet_rpc.ts:22` | `{ method, params }` |
| `xmr.wallet.rpc.pool.result` | `plugins/xmr/wallet_rpc.ts:32` | `{ method, params, result }` |
| `xmr.wallet.rpc.call.${method}` | `plugins/xmr/wallet_rpc.ts:71` | `{params,trace}` |
| `xmr.wallet.rpc.call.${method}.result` | `plugins/xmr/wallet_rpc.ts:79` | `{params, trace, result}` |
| `xmr.rpc.pool.call` | `plugins/xmr/json_rpc.ts:19` | `{ method, params }` |
| `xmr.rpc.pool.result` | `plugins/xmr/json_rpc.ts:29` | `{ method, params, result }` |
| `xmr.rpc.call.${method}` | `plugins/xmr/json_rpc.ts:64` | `{params,trace, url: this.url}` |
| `xmr.rpc.call.${method}.result` | `plugins/xmr/json_rpc.ts:72` | `{params, trace, result: data.result}` |
| `xmr.rpc.other.call.${method}` | `plugins/xmr/json_rpc.ts:105` | `{params,trace}` |
| `xmr.rpc.other.call.${method}.result` | `plugins/xmr/json_rpc.ts:109` | `{params, trace, result}` |
| `xmr.rpc.other.pool.call` | `plugins/xmr/json_rpc.ts:134` | `{ method, params }` |
| `xmr.rpc.other.pool.result` | `plugins/xmr/json_rpc.ts:144` | `{ method, params, result }` |
| `plugins.xmr.send_raw_transaction` | `plugins/xmr/index.ts:190` | `{ tx_as_hex, do_not_relay }` |
| `plugins.xmr.send_raw_transaction.result` | `plugins/xmr/index.ts:197` | `result` |
| `xmr.rpc.call` | `plugins/xmr/index.ts:209` | `{ url, method, params, trace }` |
| `xmr.rpc.call.result` | `plugins/xmr/index.ts:223` | `{ method, params, data, trace }` |
| `xmr.monero_wallet_rpc.call` | `plugins/xmr/index.ts:233` | `{ method, params, trace }` |
| `xmr.monero_wallet_rpc.result` | `plugins/xmr/index.ts:244` | `data` |
| `xmr.monero_wallet_rpc.response` | `plugins/xmr/index.ts:248` | `{ method, params, result, trace }` |
| `xmr.transfer` | `plugins/xmr/index.ts:261` | `{ destinations }` |
| `xmr.verifyPayment` | `plugins/xmr/index.ts:438` | `{ invoice_uid, paymentOption, txhex: transaction.txhex, txkey: transac` |
| `xmr.check_tx_key` | `plugins/xmr/index.ts:498` | `{ txid: tx_hash, tx_key, address }` |
| `xmr.check_tx_key.result` | `plugins/xmr/index.ts:502` | `Object.assign(result, { expected: amount })` |
| `xmr.wallet_rpc.submit_transfer` | `plugins/xmr/wallet_rpc/submit_transfer.ts:20` | `inputs` |
| `Transaction not yet confirmed` | `plugins/fb/index.ts:277`, `plugins/btc/index.ts:244` | `{ txid }` |
| `dash.insight.broadcastTx` | `plugins/dash/lib/insight.ts:10` | `{ txhex }` |
| `dash.insight.broadcastTx.error` | `plugins/dash/lib/insight.ts:23` | `{ txhex, data: response.data, status: response.status }` |
| `dash.insight.broadcastTx.result` | `plugins/dash/lib/insight.ts:28` | `{ txhex, data }` |
| `bsv.taal.broadcastTransaction` | `plugins/bsv/lib/taal.ts:31` | `{ rawTx }` |
| `bsv.taal.broadcastTransaction.result` | `plugins/bsv/lib/taal.ts:44` | `{ rawTx, data }` |
| `btc.bitcoind.broadcastTx` | `plugins/btc/bitcoind_rpc.ts:15` | `{ txhex }` |
| `btc.bitcoind.broadcastTx.result` | `plugins/btc/bitcoind_rpc.ts:34` | `response.data` |
| `websockets.server.started` | `websockets/server.ts:148`, `server/ws/plugin.ts:135` | `server.info` |
| `websockets.channel.closed` | `websockets/session.ts:205` | `{ uid: this.uid }` |
| `initializers.prometheus` | `initializers/prometheus.ts:26` | `` |
| `webhook.sendforinvoice` | `actors/paid_webhooks/actor.ts:51` | `{ uid }` |
| `webhook.invoice` | `actors/paid_webhooks/actor.ts:55` | `{ invoice }` |
| `webhook.account` | `actors/paid_webhooks/actor.ts:63` | `{ account }` |
| `webhook` | `actors/paid_webhooks/actor.ts:67` | `webhook` |
| `webhook.attempt` | `actors/paid_webhooks/actor.ts:77` | `attempt` |
| `pay.jsonv2.payment-options.error` | `server/jsonV2/handlers/protocol.ts:50` | `error` |
| `pay.jsonv2.post.error` | `server/jsonV2/handlers/protocol.ts:87` | `{ error: error.message }` |
| `pay.jsonv2.payment-verification.error` | `server/jsonV2/handlers/protocol.ts:166` | `{ error: error.message, account_id: (request as RequestWithInvoice).in` |
| `Server running at: ${server.info.uri}` | `server/v0/server.ts:532` | `` |
| `linktracker.payscreen.help` | `server/v0/handlers/support_proxy.ts:22` | `{ account: account, access_token_id: accessToken }` |
| `hapi.server.started` | `server/payment_requests/server.ts:157` | `server.info` |
| `bip70.currency.parsed` | `server/payment_requests/handlers/bip70_payment_requests.ts:24`, `server/payment_requests/handlers/bip70_payment_requests.ts:92` | `currency` |
| `bip70.${currency.code.toLowerCase()}.paymentrequest.content` | `server/payment_requests/handlers/bip70_payment_requests.ts:32` | `` |
| `bip70.payment.decoded` | `server/payment_requests/handlers/bip70_payment_requests.ts:100` | `payment` |
| `PaymentSubmission.create.error` | `server/payment_requests/handlers/bip70_payment_requests.ts:143` | `{ invoice_uid: invoice.uid, txhex: transaction.toString('hex'), header` |
| `bip70.${payment_option.currency}.transaction` | `server/payment_requests/handlers/bip70_payment_requests.ts:180` | `{ hex: transaction }` |
| `bip70.${payment_option.currency}.broadcast` | `server/payment_requests/handlers/bip70_payment_requests.ts:186` | `{ transaction, trace }` |
| `bip70.${payment_option.currency}.broadcast.result` | `server/payment_requests/handlers/bip70_payment_requests.ts:190` | `{ result: resp, trace }` |
| `paymentrequest.jsonv2` | `server/payment_requests/handlers/json_payment_requests.ts:18` | `{ currency: currency.code, invoice_uid: request.params.uid }` |
| `pay.request.bsv.content` | `server/payment_requests/handlers/bip270_payment_requests.ts:20` | `content` |
| `bsv.bip270.broadcast` | `server/payment_requests/handlers/bip270_payment_requests.ts:32` | `{ headers: request.headers, payload: request.payload }` |
| `bsv.bip270.broadcast.success` | `server/payment_requests/handlers/bip270_payment_requests.ts:68` | `{ headers: request.headers, payload: request.payload, response }` |
| `auth.app.error` | `server/auth/token.ts:95` | `{ message: 'access token not found' }` |
| `api.v1.linked_accounts.index` | `server/v1/handlers/linked_account_payments.ts:20`, `server/v1/handlers/linked_accounts.ts:13` | `{ source, target }` |
| `api.v1.linked_accounts.create` | `server/v1/handlers/linked_accounts.ts:47` | `{ ...payload, account_id: (request as AuthenticatedRequest).account.id` |
| `api.v1.linked_accounts.unlink` | `server/v1/handlers/linked_accounts.ts:81` | `{ payload, account_id: (request as AuthenticatedRequest).account.id }` |
| `api.v1.invoices.create` | `server/v1/handlers/invoices.ts:97` | `Object.assign({ account_id: (request as AuthenticatedRequest).account.` |
| `webhooks.test.received` | `server/v1/handlers/webhooks.ts:53` | `request.payload` |
| `websocket.connection` | `server/ws/plugin.ts:72`, `server/ws/plugin.ts:181` | `{ socket }` |
| `websocket.close` | `server/ws/plugin.ts:80`, `server/ws/plugin.ts:187` | `{ socket }` |
| `websocket.error` | `server/ws/plugin.ts:86`, `server/ws/plugin.ts:113`, `server/ws/plugin.ts:193` | `{ socket }` |

## Appendix B: dynamic `log.info` and `log.error` call sites

| Level | Call site | Arguments |
| --- | --- | --- |
| info | `bin/account.ts:264` | `account.toJSON()` |
| info | `bin/account.ts:277` | `account.toJSON()` |
| info | `lib/amqp.ts:89` | `routingKey, event` |
| info | `lib/log.ts:115` | `topic, payload` |
| info | `actors/payment_push_notification/actor.ts:42` | `msg.content.toString()` |
| info | `actors/detect_fees/actor.ts:57` | `invoice` |
| error | `lib/log.ts:173` | `error_type, error.message` |

## Appendix C: `log.error` names

Persisted to the `events` table with `error: true`. Not published. Not registered.

| Name | Call sites |
| --- | --- |
| `anypayServer.start.error` | `main.ts:57` |
| `uncuaghtException` | `main.ts:88`, `main.ts:92` |
| `events.error` | `bin/invoice.ts:50` |
| `Error confirming payment:` | `bin/blockbook.ts:60`, `lib/blockbook.ts:48` |
| `Failed to start Blockbook client:` | `bin/blockbook.ts:68`, `lib/blockbook.ts:56` |
| `Failed to start Blockbook listener:` | `bin/blockbook.ts:126` |
| `Uncaught exception:` | `bin/blockbook.ts:133` |
| `Unhandled rejection:` | `bin/blockbook.ts:138` |
| `nownodes.btc.sendRawTransaction.error` | `lib/nownodes.ts:87` |
| `mempool.space.feesRecommended` | `lib/mempool.space.ts:36` |
| `address.unset.locked` | `lib/core.ts:143` |
| `error sending password reset email` | `lib/password.ts:100` |
| `pay.request.create.error` | `lib/payment_requests.ts:96`, `server/v0/handlers/payment_requests.ts:31`, `server/payment_requests/handlers/payment_requests.ts:78` |
| `chain.so.api.v2.send_tx.error` | `lib/chain_so.ts:89`, `lib/chain_so.ts:105` |
| `Error confirming payment` | `lib/confirmations.ts:317` |
| `Error in confirmation monitoring process` | `lib/confirmations.ts:321` |
| `Error confirming invoice` | `lib/confirmations.ts:408` |
| `slack:channel` | `lib/slack.ts:29` |
| `blockchair.push.transaction.${coin}.error` | `lib/blockchair.ts:74` |
| `blockchair.transaction.get.${coin}.${txid}.error` | `lib/blockchair.ts:137` |
| `auth.sudo.error` | `lib/auth.ts:64` |
| `blockcypher.publish.error` | `lib/blockcypher.ts:75` |
| `bitcore.error` | `lib/pay/bip70.ts:84` |
| `paypro.bip70.error` | `lib/pay/bip70.ts:190` |
| `payment.verify.error` | `lib/pay/index.ts:117`, `plugins/bch/index.ts:92` |
| `pay.jsonv2.payment.error` | `lib/pay/json_v2/protocol.ts:217`, `server/jsonV2/handlers/protocol.ts:218` |
| `payment.error.invoice.cancelled` | `lib/pay/json_v2/protocol.ts:244`, `server/payment_requests/handlers/bip70_payment_requests.ts:117` |
| `pay.jsonv2.payment.unsigned.verify.error` | `lib/pay/json_v2/protocol.ts:312` |
| `rabbi.cron.${name}.error` | `lib/rabbi/cron.ts:82` |
| `prices.cron.fiat.error` | `lib/prices/cron.ts:45`, `lib/prices/cron.ts:59` |
| `prices.cron.crypto.error` | `lib/prices/cron.ts:75`, `lib/prices/cron.ts:96` |
| `prices.cron.cryptoInterval.error` | `lib/prices/cron.ts:84` |
| `kraken.price.pair.invalid` | `lib/prices/kraken.ts:103` |
| `io.connection.error` | `apps/wallet-bot/plugin.ts:100` |
| `apps.wallet-bot.api` | `apps/wallet-bot/plugin.ts:149`, `apps/wallet-bot/plugin.ts:215` |
| `wallet-bot.socket.io.authentication.error` | `apps/wallet-bot/auth.ts:41` |
| `apps.wallet-bot.api.handlers.invoices.create.error` | `apps/wallet-bot/api/handlers/invoices.ts:49` |
| `wallet-bot.socket.io` | `apps/wallet-bot/socket.io/amqp_queue_socket_binding.ts:65` |
| `socket.io.client` | `apps/wallet-bot/socket.io/client.ts:84` |
| `wallet-bot.socket.io.handlers.addresses.setAddress` | `apps/wallet-bot/socket.io/handlers/addresses.ts:34` |
| `wallet-bot.socket.io.handlers.addresses.setBalance` | `apps/wallet-bot/socket.io/handlers/addresses.ts:55` |
| `xmr.wallet.rpc.pool.result` | `plugins/xmr/wallet_rpc.ts:42` |
| `xmr.rpc.call.${method}.error` | `plugins/xmr/wallet_rpc.ts:89`, `plugins/xmr/json_rpc.ts:80`, `plugins/xmr/json_rpc.ts:117` |
| `xmr.rpc.pool.result` | `plugins/xmr/json_rpc.ts:39` |
| `xmr.rpc.other.pool.result.error` | `plugins/xmr/json_rpc.ts:154` |
| `xmr.verifyPayment.error` | `plugins/xmr/index.ts:455` |
| `xmr.bin.monero_wallet_cli.error` | `plugins/xmr/bin/xmr.ts:34`, `plugins/xmr/bin/xmr.ts:88` |
| `Error getting BTC confirmation` | `plugins/fb/index.ts:289`, `plugins/btc/index.ts:256` |
| `dash.insight.broadcastTx.error` | `plugins/dash/lib/insight.ts:41` |
| `bsv.taal.broadcastTransaction.error` | `plugins/bsv/lib/taal.ts:50` |
| `btc.bitcoind.broadcastTx.error` | `plugins/btc/bitcoind_rpc.ts:29` |
| `websocket.client.error` | `websockets/server.ts:97` |
| `websockets.onMessage.parse.error` | `websockets/session.ts:141` |
| `websockets.onOpen.error` | `websockets/session.ts:192` |
| `websockets.channel.close.error` | `websockets/session.ts:208` |
| `webhook.failed` | `actors/paid_webhooks/actor.ts:81`, `actors/webhooks/actor.ts:50` |
| `actors.payment_push_notification` | `actors/payment_push_notification/actor.ts:64` |
| `pay.jsonv2.payment-options.error` | `server/jsonV2/handlers/protocol.ts:51` |
| `pay.jsonv2.post.error` | `server/jsonV2/handlers/protocol.ts:89` |
| `pay.jsonv2.payment-request.error` | `server/jsonV2/handlers/protocol.ts:120` |
| `Error in invoice confirmation endpoint` | `server/routes/invoices/confirm.ts:39` |
| `hapi.error.response` | `server/v0/server.ts:187`, `server/v0/server.ts:191` |
| `api.v0.AccessTokens.create` | `server/v0/handlers/access_tokens.ts:73` |
| `api.payment-requests.cancel` | `server/v0/handlers/payment_requests.ts:65`, `server/payment_requests/handlers/payment_requests.ts:55` |
| `invoice.notfound` | `server/v0/handlers/invoices.ts:37` |
| `invoice.cancel.error.alreadycancelled` | `server/v0/handlers/invoices.ts:53` |
| `api.v0.invoices.create` | `server/v0/handlers/invoices.ts:169`, `server/v0/handlers/invoices.ts:213` |
| `no invoice found` | `server/v0/handlers/invoices.ts:278`, `server/v0/handlers/invoices.ts:378`, `server/v0/handlers/invoices.ts:433` |
| `invoices.show.error` | `server/v0/handlers/invoices.ts:385` |
| `search.error` | `server/v0/handlers/search.ts:28`, `server/v1/handlers/search.ts:22` |
| `api.v0.Accounts.update` | `server/v0/handlers/accounts.ts:31` |
| `api.v0.Accounts.create` | `server/v0/handlers/accounts.ts:101` |
| `api.v0.Accounts.showPublic` | `server/v0/handlers/accounts.ts:187` |
| `api.v0.Accounts.show` | `server/v0/handlers/accounts.ts:214` |
| `api.v0.Accounts.nearby` | `server/v0/handlers/accounts.ts:238` |
| `server.v0.handlers.addresses` | `server/v0/handlers/addresses.ts:111`, `server/v0/handlers/addresses.ts:152` |
| `PaymentSubmission.create` | `server/payment_requests/handlers/bip70_payment_requests.ts:153` |
| `bip70.${payment_option.currency}.broadcast.error` | `server/payment_requests/handlers/bip70_payment_requests.ts:195` |
| `pay.request.error` | `server/payment_requests/handlers/payment_requests.ts:235` |
| `http.payment_requests.JsonPaymentRequests.create` | `server/payment_requests/handlers/json_payment_requests.ts:89` |
| `payment.error.invoicecancelled` | `server/payment_requests/handlers/bip270_payment_requests.ts:60` |
| `bsv.bip270.broadcast.failed` | `server/payment_requests/handlers/bip270_payment_requests.ts:86` |
| `auth.passwords.validate.error` | `server/auth/password.ts:52` |
| `auth.app.error` | `server/auth/prometheus.ts:24`, `server/auth/prometheus.ts:50`, `server/auth/prometheus.ts:72` |
| `jwt.auth.error` | `server/auth/jwt.ts:59` |
| `api.v1.linked_accounts.index` | `server/v1/handlers/linked_account_payments.ts:45`, `server/v1/handlers/linked_accounts.ts:27` |
| `servers.v1.handlers.Refunds.show` | `server/v1/handlers/refunds.ts:34` |
| `api.v1.linked_accounts.create` | `server/v1/handlers/linked_accounts.ts:61` |
| `api.v1.linked_accounts.unlink` | `server/v1/handlers/linked_accounts.ts:95` |
| `listpayments` | `server/v1/handlers/payments.ts:56` |
| `api.v1.payments.index` | `server/v1/handlers/payments.ts:72` |
| `login.error` | `server/v1/handlers/account_logins.ts:28` |
| `server.addresses.remove.error` | `server/v1/handlers/addresses.ts:58` |
| `server.v1.handlers.transactions.create` | `server/v1/handlers/transactions.ts:27` |
