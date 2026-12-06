# Anypay OpenAPI

[`anypay.yaml`](anypay.yaml) is the OpenAPI 3.1 contract of the Anypay REST API, written by reading the Hapi route
definitions and handlers of `anypay/anypay` at commit `cc33554`. It documents what the server does today. Part of
[#2](https://github.com/anypay/anypay-spec/issues/2).

Check it with `npm run openapi:lint` (Redocly CLI, config in [`redocly.yaml`](../redocly.yaml)) and
`npm run events:test` (structure tests in `tools/test/openapi.test.mjs`).

## Conventions

- `x-source`: the route definition as `file:line` under `src/server/` in `anypay/anypay`. Every operation has one.
- `x-anypay-compat`: the server and its own route schema, the existing clients or the canonical event contract
  disagree. The server's real behavior is documented, and the note says how.
- `x-anypay-unknown: true`: could not be settled from code alone. Needs a live capture.
- Money is a JSON number in REST today. Events use decimal strings (D3). Parse REST amounts as decimals.

## Events and webhooks

`webhooks` has one entry per registered event type. Its payload is the CloudEvents envelope
(`$ref` to `../events/envelope.schema.json`) with `data` as a `$ref` to the type's file in `events/schemas/`, so
each event shape is defined once. The invoice create operations and `POST /r` have an `invoiceWebhook` callback
for the invoice's `webhook_url`; today the server still sends the legacy invoice row there (see
[docs/legacy-webhook-normalizer.md](../docs/legacy-webhook-normalizer.md)). WebSocket delivery is in
`generated/asyncapi.yaml`.

- `npm run openapi:bundle` writes `generated/openapi.bundled.yaml`, this file with the event schemas inlined.
  `npm run openapi:bundle:check` fails if it is stale.
- `npm run openapi:events` fails if a registered type has no webhook, a webhook does not `$ref` its schema file,
  or an object in this file has the same fields as the envelope or an event schema object (a copied shape).
- `npm run openapi:lint` lints this file and the bundle. Examples in the event schema files are validated in the
  bundle and by `events:lint`.

## Auth

| Scheme | Server strategy | Header |
| --- | --- | --- |
| `accessToken` | `token` | `Authorization: Basic base64("<token uid>:")` |
| `appToken` | `app` | `Authorization: Basic base64("<app token uid>:")` |
| `emailPassword` | `password` | `Authorization: Basic base64("<email>:<password>")`, only for `POST /access_tokens` |
| `bearerJwt` | `jwt` | `Authorization: Bearer <jwt from POST /v1/api/account/login>` |

## Open unknowns

| Where | Unknown |
| --- | --- |
| All routes | Request and response schemas are logged, not enforced (`failAction: 'log'`). Real bodies may differ. |
| Error bodies | Boom `{statusCode, error, message}` versus `{error}` per handler; 500 bodies hide the message. |
| `GET /invoices` | Account scoping not visible in the handler. Listed rows are stored invoice rows. |
| `GET /api/v1/invoices/{invoice_id}` | Shape of the optional `payment`. A missing uid returns 500, not 404. |
| `GET /v1/api/invoices/{uid}` | The handler reads a different path parameter; do not use. |
| `POST /i/{uid}`, `POST /r/{uid}` | Bodies and responses of the three JSON Payment Protocol v2 steps. |
| `GET /r/{uid}` | Protocol negotiation headers (BIP70, BIP270, JSON). |
| `GET /api/v1/prices` | Route schema says `base`, handler sends `base_currency`. |
| `GET /convert/...`, `GET /base_currencies` | Response body shapes. |
| `POST /v1/api/account/register`, `password-reset` | Response bodies. |
| Login and my-account | Which account fields clients may rely on; the server sends the whole record. |

## Routes not documented yet

These exist in the server and are left for a next pass, with the reason.

| Route | Source | Reason |
| --- | --- | --- |
| `GET /merchants/{account_id}` | `v0/server.ts:403` | merchant app or integration, next pass |
| `GET /api/accounts-by-email/{email}` | `v0/server.ts:412` | merchant app or integration, next pass |
| `GET /invoices/{invoice_id}` | `v0/server.ts:421` | v0 merchant app or v1 extra, next pass |
| `GET /accounts/{id}` | `v0/server.ts:451` | merchant app or integration, next pass |
| `GET /apps` | `v0/server.ts:463` | v0 merchant app or v1 extra, next pass |
| `GET /apps/{id}` | `v0/server.ts:473` | v0 merchant app or v1 extra, next pass |
| `POST /apps` | `v0/server.ts:483` | v0 merchant app or v1 extra, next pass |
| `GET /` | `v0/server.ts:497` | internal, test or third-party callback |
| `GET /_metrics` | `v0/server.ts:505` | internal, test or third-party callback |
| `GET /woocommerce` | `v0/plugins/merchant_app.ts:20` | WooCommerce plugin, next pass |
| `PUT /addresses/{currency}` | `v0/plugins/merchant_app.ts:192` | v0 merchant app or v1 extra, next pass |
| `POST /api/v1/addresses` | `v0/plugins/merchant_app.ts:212` | v0 merchant app or v1 extra, next pass |
| `GET /addresses` | `v0/plugins/merchant_app.ts:230` | v0 merchant app or v1 extra, next pass |
| `DELETE /addresses/{currency}` | `v0/plugins/merchant_app.ts:240` | v0 merchant app or v1 extra, next pass |
| `GET /account_addresses` | `v0/plugins/merchant_app.ts:250` | v0 merchant app or v1 extra, next pass |
| `PUT /addresses/{id}/notes` | `v0/plugins/merchant_app.ts:260` | v0 merchant app or v1 extra, next pass |
| `POST /v0/search` | `v0/plugins/merchant_app.ts:279` | v0 merchant app or v1 extra, next pass |
| `GET /account` | `v0/plugins/merchant_app.ts:294` | v0 merchant app or v1 extra, next pass |
| `PUT /account` | `v0/plugins/merchant_app.ts:304` | v0 merchant app or v1 extra, next pass |
| `GET /coins` | `v0/plugins/merchant_app.ts:314` | v0 merchant app or v1 extra, next pass |
| `POST /password-resets` | `v0/plugins/merchant_app.ts:324` | v0 merchant app or v1 extra, next pass |
| `POST /password-resets/{uid}` | `v0/plugins/merchant_app.ts:337` | v0 merchant app or v1 extra, next pass |
| `PUT /settings/denomination` | `v0/plugins/merchant_app.ts:350` | v0 merchant app or v1 extra, next pass |
| `GET /settings/denomination` | `v0/plugins/merchant_app.ts:360` | v0 merchant app or v1 extra, next pass |
| `GET /firebase_token` | `v0/plugins/merchant_app.ts:370` | merchant app or integration, next pass |
| `POST /firebase_token` | `v0/plugins/merchant_app.ts:380` | merchant app or integration, next pass |
| `PUT /firebase_token` | `v0/plugins/merchant_app.ts:390` | merchant app or integration, next pass |
| `GET /support/{token}` | `v0/plugins/merchant_app.ts:400` | merchant app or integration, next pass |
| `GET /grab_and_go_items` | `v0/plugins/merchant_app.ts:418` | merchant app or integration, next pass |
| `POST /accounts` | `v0/plugins/merchant_app.ts:427` | v0 merchant app or v1 extra, next pass |
| `GET /api_keys` | `v0/plugins/merchant_app.ts:443` | merchant app or integration, next pass |
| `POST /kraken_api_keys` | `v0/plugins/merchant_app.ts:453` | merchant app or integration, next pass |
| `GET /kraken_api_keys` | `v0/plugins/merchant_app.ts:463` | merchant app or integration, next pass |
| `DELETE /kraken_api_keys` | `v0/plugins/merchant_app.ts:473` | merchant app or integration, next pass |
| `GET /v1/api/account/access-keys` | `v1/routes.ts:68` | v0 merchant app or v1 extra, next pass |
| `GET /v1/api/linked-accounts` | `v1/routes.ts:109` | v0 merchant app or v1 extra, next pass |
| `POST /v1/api/linked-accounts` | `v1/routes.ts:126` | v0 merchant app or v1 extra, next pass |
| `DELETE /v1/api/linked-accounts/{id}` | `v1/routes.ts:142` | v0 merchant app or v1 extra, next pass |
| `GET /v1/api/linked-accounts/{account_id}/payments` | `v1/routes.ts:159` | v0 merchant app or v1 extra, next pass |
| `POST /v1/api/test/webhooks` | `v1/routes.ts:531` | internal, test or third-party callback |
| `POST /v1/api/fail` | `v1/routes.ts:540` | internal, test or third-party callback |
| `GET /v1/woocommerce/checkout_images` | `v1/routes.ts:558` | WooCommerce plugin, next pass |
| `GET /v1/woocommerce/checkout_image` | `v1/routes.ts:567` | WooCommerce plugin, next pass |
| `PUT /v1/woocommerce/checkout_image` | `v1/routes.ts:577` | WooCommerce plugin, next pass |
| `GET /v1/woocommerce/accounts/{account_id}/checkout_image.png` | `v1/routes.ts:592` | WooCommerce plugin, next pass |
| `POST /v1/api/search` | `v1/routes.ts:601` | v0 merchant app or v1 extra, next pass |
| `GET /v1/api/account/invoices/{invoice_uid}/refund` | `v1/routes.ts:617` | v0 merchant app or v1 extra, next pass |
| `POST /v1/api/transactions` | `v1/routes.ts:642` | v0 merchant app or v1 extra, next pass |
| `POST /v1/api/transactions/decode` | `v1/routes.ts:658` | v0 merchant app or v1 extra, next pass |
| `POST /api/v1/blockcypher/webhooks` | `v1/routes.ts:675` | internal, test or third-party callback |
| `POST /r/{uid}/pay/{currency}/bip270` | `payment_requests/server.ts:104` | binary or legacy wallet protocol, next pass |
| `POST /r/{uid}/pay/{currency}/bip70` | `payment_requests/server.ts:110` | binary or legacy wallet protocol, next pass |
| `GET /csv_reports.csv` | `v0/handlers/csv_reports.ts:13` | CSV export, next pass |
| `GET /reports/csv/payments.csv` | `v0/handlers/csv_reports.ts:62` | CSV export, next pass |
