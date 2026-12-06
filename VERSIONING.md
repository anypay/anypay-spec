# Versioning Policy

This document describes how the anypay-spec repository handles versioning for specifications, schemas, and APIs.

## Overview

The anypay-spec repository contains multiple types of versioned artifacts:

1. **Specification releases** (the repository as a whole)
2. **CloudEvents schemas** (individual event definitions)
3. **OpenAPI specifications** (REST API contracts)

Each has different versioning requirements, described below.

## Specification Releases

The repository itself is versioned using Git tags in the format `vX.Y` or `vX.Y.Z` (the first release is `v0.1.0`; 0.x
releases are pre-1.0):

- **Major version (`X`)**: Incremented when breaking changes are introduced to any public contract
- **Minor version (`Y`)**: Incremented for non-breaking additions (new schemas, new endpoints, optional fields)

### Examples

- `v1.0` - Initial release
- `v1.1` - Added new event schemas, no breaking changes
- `v2.0` - Breaking change in an existing API or event schema

### Release Process

Follow the release checklist in [docs/spec-versioning.md](docs/spec-versioning.md#release-checklist-for-the-spec):
update `CHANGELOG.md`, commit to `main`, then create and push a signed tag (`git tag -s vX.Y.Z`). Tags are created
only by Steven, never by an automated worker. Each client declares the release it implements as `spec_version`
(`vX.Y`, the major and minor of the tag) in its `capabilities.json`, and a reusable check fails a client that is a
minor version behind or misses a required primitive.

Releases are immutable. Once a tag is published, its contents do not change. Bug fixes and corrections go in the next release.

## CloudEvents Schema Versioning

CloudEvents schemas follow a versioned naming convention where the version is **embedded in the event type name**:

```text
com.anypayx.<resource>.<action>.v<N>
```

### Schema Versioning Examples

- `com.anypayx.invoice.created.v1` - First version of the invoice created event
- `com.anypayx.invoice.created.v2` - Second version (breaking change from v1)
- `com.anypayx.payment.completed.v1` - First version of the payment completed event

### Breaking Changes in Schemas

A breaking change requires a new schema version. Breaking changes include:

- Removing a field
- Renaming a field
- Changing a field's type
- Making an optional field required
- Changing the structure of nested objects

### Enforced compatibility check

`npm run events:compat` (`tools/compat-events.mjs`, run in CI) compares `events/` with the newest `v*` tag, or with
`--base <ref>`. For every type that is `stable` or `deprecated` at that tag, it fails on: a removed or retyped field,
a new required field, a narrowed enum or `const`, a tighter length, range, pattern or `propertyNames`, a closed
object (`additionalProperties: false`), a removed type, a stable type going back to `draft`, or a deprecated type
coming back. Changes inside `common.v1.json` are checked through every `$ref`. `draft` types are not checked. With no
tag yet (first release) the check passes.

### Non-Breaking Changes

Non-breaking changes can be made to an existing schema version:

- Adding optional fields
- Relaxing validation constraints (e.g., making a required field optional, widening an enum)
- Clarifying documentation without changing behavior

### Deprecation Policy

Old schema versions are **kept indefinitely** until no consumers remain:

1. When a new version is published, the old version is marked deprecated in its schema (`deprecated: true`)
2. Clients should migrate to the new version, but Anypay services continue to emit the old version during the transition period
3. Once telemetry shows no consumers of the old version, it may be removed in a future major release

Deprecation notices should include:

- The version being deprecated
- The version to migrate to
- The expected removal timeline

## OpenAPI Specification Versioning

The OpenAPI specification uses the `info.version` field to indicate its version:

```yaml
info:
  version: "1.0.0"
```

OpenAPI specs follow [Semantic Versioning (SemVer)](https://semver.org/):

- **Major version**: Breaking changes (removed endpoints, renamed fields, incompatible request/response changes)
- **Minor version**: New endpoints or optional fields added (backward-compatible)
- **Patch version**: Documentation updates, clarifications, bug fixes in descriptions

### Breaking Changes in OpenAPI

Breaking changes include:

- Removing an endpoint
- Removing or renaming a request or response field
- Changing a field's type or constraints
- Changing authentication requirements

When a breaking change is necessary:

1. Increment the major version in `info.version`
2. Update the OpenAPI file name if applicable (e.g., `anypay-api.v2.yaml`)
3. Keep the old version available during the deprecation period
4. Document migration steps

## Atomic Contract Updates

### Registry + Spec + Version in One PR Rule

When introducing a new major version or a breaking change, the following must be updated **in a single atomic PR**:

1. **Schema or OpenAPI definition** - The new or modified contract
2. **Registry updates** - `events/registry.yaml` for CloudEvents, or the OpenAPI version bump
3. **Version bump** - Increment the appropriate version number
4. **Documentation** - Explain the breaking change and migration path
5. **Test vectors** (if applicable) - Update examples to reflect the new version

This ensures the registry, specifications, and versions remain synchronized.

See [AGENTS.md](AGENTS.md) for more details on agent-specific requirements.

## Backward Compatibility

anypay-spec prioritizes backward compatibility:

- Existing clients should not break when new versions are released
- Old versions of schemas and APIs are retained during deprecation periods
- Breaking changes are introduced as new versions (`.v2`, `v2.0.0`) rather than modifying existing versions

## Questions?

If you're unsure whether a change is breaking, or how to version it, open an issue or ask a maintainer before submitting your PR.
