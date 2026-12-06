# Changelog

All notable changes to the anypay-spec repository are listed here. The repository is versioned by Git tag; see
[VERSIONING.md](VERSIONING.md).

## Unreleased

- Generated event catalog `events/CATALOG.md` and AsyncAPI 3.1 document `generated/asyncapi.yaml`, both checked for
  staleness in CI; `npm run asyncapi:lint` validates the AsyncAPI document and its message examples (#11).
- OpenAPI `webhooks` for every registered event type and an `invoiceWebhook` callback on invoice creation. Event
  payloads `$ref` the envelope and event schema files instead of copying them; `generated/openapi.bundled.yaml` is
  the bundled document, and `npm run openapi:events` fails on a missing webhook or a copied event shape (#12).
- `anypay-events-check` (`tools/events-check.mjs`, `actions/events-check`): producer and consumer repositories check
  that the event types they emit or consume are registered and not deprecated (#13). See
  [docs/events-check.md](docs/events-check.md).
- `npm run docs:build` writes `dist-docs/`, the static schemas site for
  `anypayx.com/docs/cloud-events-json-schemas/` (index, `latest/`, `v1/`, a page per event, schema files at their
  `$id` URLs, `llms.txt`); CI checks its links and uploads it as an artifact on merges to `main` (#14).
- Client `spec_version` (`vX.Y`), the `capabilities.json` schema, the provisional P1 to P14 primitive table (PHP may
  omit P11 only) and `actions/capabilities-check`, which fails a client a minor version behind or missing a MUST.
  Signed-tag release checklist in [docs/spec-versioning.md](docs/spec-versioning.md) (#16).

## 0.1.0 - 2026-12-03

First release. Version 0.x means the specification is usable but not yet declared 1.0.

### Decisions

- Payments use `txid` as the canonical transaction id field (D-1). `hash` is accepted only by the legacy webhook
  normalizer, which renames it to `txid`. `confirmation.hash` is a block hash and is unchanged.
- Decisions D-1 to D-6 and the `POST /r` options are recorded in [docs/decisions.md](docs/decisions.md).

### Events

- CloudEvents registry format, envelope schema, and the naming lint. Every type uses the `com.anypayx.` prefix.
- Stable: `com.anypayx.invoice.created.v1`, `invoice.paid.v1`, `invoice.cancelled.v1`,
  `payment.confirming.v1` and `payment.confirmed.v1`, with the shared `common.v1.json` definitions.
  `npm run events:compat` blocks breaking changes to them from this tag on.
- Deprecated: `com.anypayx.payment.failed.v1` (replaced by `payment.reverted`, D-5).
- Draft: `payment.reverted`, `price.updated`, `account.created`, `address.set`, `address.removed`, `refund.paid`,
  `webhook.sent` and `webhook.failed`, until their payloads are checked against a live server.
- Server event inventory and a legacy webhook normalizer with vectors.
- Generated event types for nine languages in `generated/`.

### API and vectors

- OpenAPI 3.1 contract extracted from the server routes.
- Test vectors v0 for HTTP, URI, auth and money.

### Tooling

- Compatibility check for stable event schemas against the newest `v*` tag.
- CI for Markdown, YAML and link linting.
