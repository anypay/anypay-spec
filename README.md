# anypay-spec

Anypay OpenAPI, CloudEvents JSON Schemas, test vectors, and client conformance spec.

This repository defines the contracts for Anypay's APIs and event streams, enabling client library developers to build compliant implementations.

## Table of Contents

- [Overview](#overview)
- [Repository Structure](#repository-structure)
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

## Repository Structure

```text
anypay-spec/
├── openapi/              # OpenAPI specifications for REST APIs
├── events/
│   ├── schemas/          # JSON Schema files for CloudEvents
│   └── registry.yaml     # Event type registry mapping types to schemas
├── vectors/              # Test vectors for client validation
├── harness/              # Conformance test harness
├── generated/            # Generated artifacts (do not edit by hand)
├── docs/                 # Human-readable documentation
├── tools/                # Code generation and validation scripts
├── AGENTS.md             # Instructions for AI agents working on this repo
├── CONTRIBUTING.md       # Contribution guidelines
├── VERSIONING.md         # Versioning policy
└── LICENSE               # MIT License
```

## Getting Started

### For Client Library Developers

If you're building a client library or SDK for Anypay:

1. Review the OpenAPI specifications in `openapi/`
2. Review the CloudEvents schemas in `events/schemas/` and `events/registry.yaml`
3. Use the test vectors in `vectors/` to validate your implementation
4. Run the conformance harness in `harness/` to ensure compliance (once implemented)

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
