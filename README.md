# anypay-spec

Anypay OpenAPI, CloudEvents JSON Schemas, test vectors, and client conformance spec.

This repository defines the contracts for Anypay's APIs and event streams, enabling client library developers to build compliant implementations.

## Table of Contents

- [Overview](#overview)
- [Product principles](#product-principles)
- [Repository Structure](#repository-structure)
- [Adding an event](#adding-an-event)
- [Getting Started](#getting-started)
- [Documentation](#documentation)
- [Contributing](#contributing)
- [Versioning](#versioning)
- [License](#license)

## Overview

The **anypay-spec** repository contains:

- **OpenAPI specifications** for Anypay's REST APIs
- **CloudEvents JSON Schemas** for event-driven integrations
- **Test vectors** providing canonical input/output examples
- **Conformance test harness** to validate client implementations
- **Documentation** on API usage, event schemas, and integration patterns

This repository is the source of truth for Anypay's public contracts. Client libraries, SDKs, and integrations should be built against these specifications.

## Product principles

Steven decided these product principles on December 2, 2026, at about 11:45 PM America/Chicago (CT). The chain list and Lightning were refined later the same evening. They apply to the product, not only to this spec repo. Wire-level contract decisions are in [docs/decisions.md](docs/decisions.md).

- **Non-custodial:** Anypay never holds funds. Funds always go directly from buyer to seller.
- **Hosted and self-hosted:** both options exist for developers. It is not either/or.
- **Multi-chain:** Anypay is open to other chains, not Bitcoin-only and not Bitcoin-first. Named chains include Ethereum, XRP, Solana, and whatever chains are getting volume. Lightning is equally important as on-chain Bitcoin, not a secondary option. Bitcoin regtest is one dev-sandbox feature; other chains' test networks are future work.

Pricing is still an open decision.

## Repository Structure

```text
anypay-spec/
├── openapi/              # OpenAPI specifications for REST APIs
├── events/
│   ├── schemas/          # JSON Schema (2020-12) data schemas, one file per event type
│   ├── examples/         # Example CloudEvents envelopes
│   ├── envelope.schema.json   # CloudEvents 1.0 envelope schema
│   ├── registry.schema.json   # Schema that validates registry.yaml
│   └── registry.yaml     # Event type registry mapping types to schemas
├── vectors/              # Test vectors for client validation
│   ├── events/           # Full CloudEvents envelopes
│   └── normalizer/       # Legacy webhook normalizer input and expected output
├── harness/              # Conformance test harness
├── live/                 # Live check of the production API against openapi/ (scheduled)
├── generated/            # Generated artifacts (do not edit by hand)
├── docs/                 # Human-readable documentation
├── tools/                # Code generation and validation scripts
├── AGENTS.md             # Instructions for AI agents working on this repo
├── CONTRIBUTING.md       # Contribution guidelines
├── VERSIONING.md         # Versioning policy
└── LICENSE               # MIT License
```

## Adding an event

The decisions behind the contracts (txid, decimal strings, what `invoice.paid` means and more) are in
[docs/decisions.md](docs/decisions.md).

Every Anypay event is registered in [events/registry.yaml](events/registry.yaml) and described by a JSON Schema
(draft 2020-12) in `events/schemas/`. To add one:

1. Pick a type name: `com.anypayx.<resource>.<action>.v<N>`. It must be reverse-DNS, past tense and versioned,
   for example `com.anypayx.invoice.paid.v1`. An in-progress action such as `confirming` is allowed only if it is listed
   under `naming_exceptions` in the registry, with a reason in the PR.
2. Write the data schema as `events/schemas/<type>.json`. Its `$id` must be `schema_base_url` plus the file name. Include
   `$schema`, `$id`, `title`, `description` and at least one entry in `examples`.
3. Add an entry to `events/registry.yaml` with `type`, `source`, `subject`, `producers`, `consumers`, `schema`,
   `schema_version` (the `N` in the type), `status` (`draft`, `stable` or `deprecated`), `description` and `fires_when`.
   If the server already sends the event under a legacy `{topic, payload}` topic, also set `legacy_topic` (unique)
   so the [legacy webhook normalizer](docs/legacy-webhook-normalizer.md) maps it, and add vectors under
   `vectors/normalizer/`.
4. Optionally add a full envelope under `vectors/events/`. CI validates it against the envelope schema and the
   registered data schema.
5. Add the type's webhook to `openapi/anypay.yaml` (see [openapi/README.md](openapi/README.md)). Regenerate the
   language types, the [event catalog](events/CATALOG.md), the AsyncAPI document and the bundled OpenAPI, and commit
   them with the schema (CI fails if any is stale):

   ```bash
   npm run codegen
   npm run catalog   # events/CATALOG.md and generated/asyncapi.yaml
   npm run openapi:bundle   # generated/openapi.bundled.yaml
   ```

6. Run the checks before you push:

   ```bash
   npm run events:lint     # registry, envelope, naming, $id, examples and vectors
   npm run codegen:check   # generated/ matches the schemas
   npm run catalog:check   # events/CATALOG.md and generated/asyncapi.yaml are current
   npm run asyncapi:lint   # AsyncAPI parser rules, and every message example matches its payload
   npm run openapi:events  # every type is an OpenAPI webhook that $refs its schema file
   npm run events:test     # tests for each lint rule, the envelope schema and codegen
   npm run codegen:smoke   # each generated language parses every vector (needs the toolchains)
   ```

Envelope rules (see [events/envelope.schema.json](events/envelope.schema.json)): `specversion` is `1.0`,
`datacontenttype` is `application/json`, `actor` is `user:<id>`, `agent:<id>` or `system:<id>` and never a raw email,
and `traceparent` is a W3C trace context value. Breaking changes need a new `.v<N>`; see [VERSIONING.md](VERSIONING.md).

## Schemas site

`npm run docs:build` writes `dist-docs/` (build output, never committed): the static site for
`https://anypayx.com/docs/cloud-events-json-schemas/`, with an index, `latest/` and `v1/` pages, a page per event,
the raw schema files at their `$id` URLs, `CATALOG.md`, `asyncapi.yaml`, the bundled `openapi.yaml`, `llms.txt` and a
`_headers` file that allows cross-origin reads of the schemas. The pages need no JavaScript. CI checks every
internal link and `$id`, and uploads `dist-docs` as an artifact on every merge to `main`. Hosting it is a separate
step.

## Legacy webhooks

Until the legacy-format cutoff, the server still sends `{topic, payload}` messages and flat invoice rows. Every
client library normalizes both into the v1 event data, as specified in
[docs/legacy-webhook-normalizer.md](docs/legacy-webhook-normalizer.md). Try the reference implementation with:

```bash
echo '{"topic":"invoice.paid","payload":{"invoice":{"uid":"abc","status":"paid"},"payment":{"chain":"BSV","currency":"BSV","hash":"f00d","status":"paid"}}}' \
  | node tools/normalize-legacy.mjs
```

## Getting Started

### For Client Library Developers

If you're building a client library or SDK for Anypay:

1. Review the OpenAPI specifications in `openapi/`
2. Review the CloudEvents schemas in `events/schemas/` and `events/registry.yaml`, or the generated
   [event catalog](events/CATALOG.md) and AsyncAPI 3.1 document (`generated/asyncapi.yaml`)
3. Use the generated event types in `generated/` (TypeScript, Python, Go, Rust, PHP, Swift, Kotlin, C# and C++);
   see [generated/README.md](generated/README.md)
4. Use the test vectors in `vectors/` to validate your implementation
5. Check the events your repository emits and consumes with [anypay-events-check](docs/events-check.md), and declare
   your `spec_version` and primitives in `capabilities.json` ([docs/spec-versioning.md](docs/spec-versioning.md))
6. Run the conformance harness in `harness/` to ensure compliance (once implemented)

### For Contributors

If you want to contribute schemas, API definitions, or documentation:

1. Read [CONTRIBUTING.md](CONTRIBUTING.md) for detailed guidelines
2. Review [VERSIONING.md](VERSIONING.md) to understand how breaking changes work
3. Check the [open issues](https://github.com/anypay/anypay-spec/issues) for tasks
4. Follow the development workflow in [AGENTS.md](AGENTS.md) if you're using AI-assisted tools

## Documentation

- [CONTRIBUTING.md](CONTRIBUTING.md) - How to contribute
- [VERSIONING.md](VERSIONING.md) - Versioning policy and release process
- [AGENTS.md](AGENTS.md) - Rules for AI agents and Cloud Agents
- [docs/decisions.md](docs/decisions.md) - Spec contract decisions and product principles
- [docs/inventory/anypay-server-events.md](docs/inventory/anypay-server-events.md) - Inventory of every event the Anypay server emits or consumes

Additional documentation will be added in the `docs/` directory as the specification evolves.

## Contributing

We welcome contributions! Please see [CONTRIBUTING.md](CONTRIBUTING.md) for details on:

- Reporting issues
- Proposing changes
- Running linters and tests locally
- Pull request process

**Key principle:** Run all linters and tests locally before pushing (green-before-push). CI minutes cost money.

## Versioning

anypay-spec follows a versioning policy designed to minimize breaking changes:

- Specification releases are tagged as `vX.Y` (e.g., `v1.0`, `v1.1`)
- CloudEvents schemas embed versions in type names (e.g., `invoice.created.v1`, `invoice.created.v2`)
- OpenAPI specs use Semantic Versioning (`1.0.0`, `2.0.0`)

See [VERSIONING.md](VERSIONING.md) for the full policy.

## License

This project is licensed under the MIT License. See the [LICENSE](LICENSE) file for details.
