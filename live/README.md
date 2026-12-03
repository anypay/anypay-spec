# Live API check

`live/` sends every operation in [`openapi/anypay.yaml`](../openapi/anypay.yaml) to a running Anypay server,
production by default, and checks each answer against the spec: the status must be one the spec documents,
and a JSON body must validate against the documented schema.

It is separate from the conformance harness in [`harness/`](../harness) (issue #7), which replays recorded
vectors against a stub. This check answers a different question: does the real server still do what the
contract says?

## How it runs

- [`plan.mjs`](plan.mjs) has one entry per operation, in run order. `npm run events:test` fails if the plan
  and the spec ever list different operations, so a new route cannot go untested by accident.
- [`run.mjs`](run.mjs) runs the plan, prints one line per operation, writes a table to the GitHub job
  summary, and exits non-zero if any operation failed or got no answer.
- [`live-api.yml`](../.github/workflows/live-api.yml) runs it daily at 07:47 UTC and on demand. It never runs
  on push.

Each result is one of:

| Result | Meaning |
| --- | --- |
| PASS | Expected status, documented, body matches the schema. |
| FAIL | Wrong or undocumented status, or the body breaks the schema. The detail says which. |
| UNREACHABLE | No answer from the server. After three in a row the rest are not sent. |
| SKIPPED | Not sent, with the reason: a secret is missing, an earlier step failed, or the route is unsafe. |

## Safety

- Only a dedicated test merchant is used. The runner refuses an `ANYPAY_E2E_EMAIL` that does not contain
  `anypayx-e2e`.
- Invoices are 0.01 USD, carry `external_id: anypayx-e2e-<run>` and the memo
  `anypayx-e2e test invoice, never paid`, are never paid, and are cancelled at the end.
- The payout address set during the run is a Bitcoin burn address, and it is removed at the end.
- Payment protocol (`POST /i/{uid}`, `POST /r/{uid}`): only the first step, choosing a coin, is sent. The
  verification and payment steps, which check and broadcast a transaction, are never sent. A test enforces it.
- `registerAccount` is probed with the existing test email, which the server must refuse, so no account is
  created.
- `requestPasswordReset` sends email, so it is skipped unless the run is started with "allow email".
- `createAccessToken` adds one token to the test account per run; the API has no route to delete one.
- Requests are spaced 500 ms apart (`ANYPAY_LIVE_DELAY_MS`), one run at a time.

## Secrets

Add them in [Settings, Secrets and variables, Actions](https://github.com/anypay/anypay-spec/settings/secrets/actions).
Without them, only the public operations run.

| Name | Kind | Purpose |
| --- | --- | --- |
| `ANYPAY_E2E_EMAIL` | secret | Login of a dedicated test merchant on the API, for example `qa+anypayx-e2e@example.com`. |
| `ANYPAY_E2E_PASSWORD` | secret | Its password. |
| `ANYPAY_E2E_APP_TOKEN` | secret | An app token of that merchant, for the `/r` payment-request routes. |
| `ANYPAY_API_URL` | variable | API to test. Default `https://api.anypayx.com`. |

## Run locally

```sh
npm install
node live/run.mjs                              # public operations only
ANYPAY_E2E_EMAIL=... ANYPAY_E2E_PASSWORD=... node live/run.mjs --json results.json
node live/run.mjs --only listPrices,listCoins  # a subset
```

Behind an HTTPS proxy, Node's `fetch` needs `NODE_USE_ENV_PROXY=1` (Node 22.21 or later).
