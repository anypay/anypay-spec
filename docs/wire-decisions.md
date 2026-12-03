# Wire decisions

How clients map the canonical names in this spec to what the Anypay server accepts and sends today. Every row says
what the client does, what the server does now, and where the evidence is. Server references are
`anypay/anypay` at commit `cc33554`, relative to `src/`. The decisions behind these rows (D3, D-1 to D-6) were
approved by Steven on 2026-12-03 and are recorded in [decisions.md](decisions.md).

Part of [#15](https://github.com/anypay/anypay-spec/issues/15). The legacy event formats are covered in
[legacy-webhook-normalizer.md](legacy-webhook-normalizer.md).

## Index

| # | Topic | Clients send or expect | Server today | Decision | Needs a server change |
| --- | --- | --- | --- | --- | --- |
| W1 | Money field name | `amount` | `amount` in requests; `quote.value` in events | D3, D-2 | No (events: legacy normalizer until the cutoff) |
| W2 | Money representation | decimal string | JSON number in REST and events | D-3 | No (clients parse numbers as decimals) |
| W3 | Webhook and redirect URLs on `POST /r` | `options.webhook_url`, `options.redirect_url` | reads `webhook_url`, `redirect_url` | D3 (amended) | Yes, `needs:steven`: the route schema must keep these keys |
| W4 | Payment URI | `pay:?r={base}/r/{uid}` | coin schemes for some chains | D3 | No |
| W5 | Event name field | CloudEvents `type` | `topic` (and `type` on one WebSocket message) | registry | Yes, `needs:steven`: legacy cutoff (issue 013) |
| W6 | Payment id | `txid` | `txid` in typed events; `hash` in the flat row and REST invoice | D-1 | Yes, `needs:steven`: legacy cutoff (issue 013) |
| W7 | Price pair field | `base_currency` | `base_currency` (route schema says `base`) | this doc | No |
| W8 | Coin list key | `coins` | `coins` (route schema says `addresses`) | this doc | No |
| W9 | WebSocket host | `wss://wss.anypayx.com` | same, overridable with `ANYPAY_WEBSOCKETS_URL` | this doc | No |

`needs:steven` marks a row whose final form depends on a server change (issues 012 and 013). Until that change ships,
clients keep the mapping in the row.

## W1: `amount`, not `value`

- **Clients:** send `amount` in every request body. Read `quote.amount` in events.
- **Server:** `POST /invoices` and `POST /api/v1/invoices` validate `amount: Joi.number().required()`
  (`server/v0/plugins/merchant_app.ts:59-90`, `:113-135`). `createInvoice` reads only `params.amount`
  (`lib/invoices.ts:149-175`). Events send `invoice.quote.value` (`lib/invoices.ts:256-259`).
- **Why:** `amount` is what the routes and handlers use. `value` appears only in event payloads and in old clients.
- **Mapping until the cutoff:** the legacy normalizer renames `quote.value` to `quote.amount`.

## W2: decimals are strings

- **Clients:** hold money as a decimal type, never a binary float. Events carry strings matching
  `^-?(0|[1-9][0-9]*)(\.[0-9]+)?$`. REST requests may send a decimal string or a number (`RequestAmount` in the
  OpenAPI). REST responses send JSON numbers; clients parse them as decimals (`vectors/money/`).
- **Server:** `Number(invoice.amount)` in events (`lib/invoices.ts:257`); JSON numbers in REST.
- **Why:** 8-decimal and 18-decimal assets do not fit a binary float.

## W3: `webhook_url` and `redirect_url` on `POST /r`

- **Clients:** send `options.webhook_url`, `options.redirect_url` and `options.memo`.
- **Server:** the route schema declares `options.webhook` and `options.redirect`
  (`server/v0/server.ts:334-360`), but the handlers read and store only `webhook_url`, `redirect_url` and `memo`.
  The route uses `failAction: 'log'`, so the body reaches the handler even though it breaks the route schema.
- **Amendment:** D3 first said clients map `webhook_url` to the server's `webhook`. The code shows that mapping
  would lose the URL, so D3 was amended on 2026-12-03 ([decisions.md](decisions.md)). The OpenAPI marks `webhook` and
  `redirect` deprecated.
- **`needs:steven`:** if the route schema is ever enforced or fixed, it must add `webhook_url`, `redirect_url` and
  `memo`, or `stripUnknown: true` (`server/v0/server.ts:129`) drops them.

## W4: payment URI

- **Clients:** build `pay:?r={base}/r/{uid}`, where `base` is the API origin, for example
  `pay:?r=https://api.anypayx.com/r/F28WujS5X`.
- **Server:** `computeInvoiceURI` (`lib/uri.ts:42-45`) uses a coin scheme where one is known (`bitcoin:`,
  `bitcoincash:`, ...) and `pay` otherwise. The `?r=` URL is the same.
- **Why:** one scheme for every chain. Wallets that read BIP 270 / JSON payment protocol follow the `r` URL.
- **Vectors:** `vectors/uri/` (`expected.canonical` and `expected.server`).

## W5: `topic` versus `type`

- **Clients:** use the CloudEvents `type` (`com.anypayx.<resource>.<action>.v<N>`) from the registry.
- **Server:** webhooks, the WebSocket and the bus use `{topic, payload}` with short topics (`invoice.paid`). One
  client-to-server WebSocket message, `invoice.subscribe`, uses `type` instead of `topic`
  (`server/ws/plugin.ts:204-206`), and `websocket.authenticated` uses `data` instead of `payload`
  ([inventory](inventory/anypay-server-events.md#websocket-messages)).
- **Mapping until the cutoff:** each registry entry's `legacy_topic` maps a topic to its type. Clients send
  `{"type": "invoice.subscribe", "payload": {"uid": ...}}` exactly as the server expects; it is a command, not an event.
- **`needs:steven`:** the server emits CloudEvents only after the legacy cutoff (issue 013).

## W6: `txid`, not `hash`

- **Clients:** read `payment.txid` in events.
- **Server:** the six typed event builders use `txid`. The legacy flat invoice row, the REST invoice and the old
  AsyncAPI use `hash`. `revertPayment` looks payments up by `invoices.hash` (`lib/confirmations.ts:209-216`).
- **Why:** D-1. `txid` also avoids a clash with `confirmation.hash`, a block hash.
- **Mapping until the cutoff:** the legacy normalizer renames `hash` to `txid`. The REST invoice keeps `hash`
  (documented with `x-anypay-compat` in the OpenAPI).
- **`needs:steven`:** the flat row stops being sent at the legacy cutoff (issue 013).

## W7: `base_currency`, not `base`

- **Clients:** read `base_currency` in price rows (`GET /api/v1/prices`) and in `price.updated` events.
- **Server:** the route's response schema names the field `base`, but the handler returns `base_currency`
  (`server/v1/routes.ts:684`). The schema is not enforced (`failAction: log`), so `base_currency` is what clients
  receive. The `prices` table column is `base_currency`.
- **Why:** document what is sent. `base` in the route schema is a stale name.

## W8: `coins`, not `addresses`

- **Clients:** read `coins` from `GET /v1/api/system/coins`, with `logo` (not `icon`), `precision` and `color`.
- **Server:** the route's response schema wraps the list in `addresses`; the handler returns `coins`
  (`server/v1/routes.ts:510`). Not enforced, so `coins` is what clients receive.

## W9: WebSocket host

- **Clients:** connect to `wss://wss.anypayx.com` by default and let the user override the URL. Plain `ws://` is for
  local development only.
- **Server:** `ANYPAY_WEBSOCKETS_URL` defaults to `wss://wss.anypayx.com` (`lib/config.ts:161-164`) and the
  server's own WebSocket client uses it (`server/ws/client.ts:8`). Two endpoints exist: `websockets/server.ts`
  (token in `Authorization: Bearer` or `?token=`) and `server/ws/plugin.ts` (header `anypay-invoice-uid` or
  `anypay-access-token`).
- **Caveat:** `anypayx.com` expired on 2026-11-23 and the host could not be reached when this was written, so the
  default is from code only.

## Unknown items U1 to U9

Issue #15 asks for each unknown item from `client-libraries-spec.md` to be resolved with evidence or listed as still
unknown. That document is not in this repository or the knowledge base, so only U2 can be identified.

| Item | Question | Status | Evidence |
| --- | --- | --- | --- |
| U2 | Does production accept `value` on `POST /invoices` in addition to `amount`? | Resolved from code: no. A body with only `value` passes the route (`failAction: 'log'`) but `createInvoice` reads only `amount`, so the invoice gets no amount. Not confirmed live (the API host is unreachable). | `server/v0/plugins/merchant_app.ts:59-90`, `server/v0/handlers/invoices.ts:115-125`, `lib/invoices.ts:149-175`. anypay-cli now sends `amount`. |
| U1, U3 to U9 | Unknown: the questions themselves are in `client-libraries-spec.md`, which is not available. | Still unknown | Steven to point to the document, or close these items. |

Answers found while writing this document that may match some of those items: W3 (webhook and redirect keys),
W7 (`base_currency`), W8 (`coins`), W9 (WebSocket host).
