# Spec versioning and client capabilities

Every Anypay client library (TypeScript, Python, Go, Rust, PHP, and the Swift, Kotlin, C# and C++ clients) tracks
one spec release and says what it implements in a machine-checkable manifest. A shared check fails a client that
falls behind or leaves out a required primitive.

## spec_version

`spec_version` is `vX.Y`: the major and minor of the spec's release, which is `version` in `package.json` and the
`vX.Y.Z` tag (release 0.1.0, tag `v0.1.0`, is `v0.1`). Patch releases do not change it.

- Increase **Y** for additions: a new event type, endpoint, optional field or primitive.
- Increase **X** for a breaking change to any public contract (see [VERSIONING.md](../VERSIONING.md)).

A client must declare exactly the current `vX.Y`. One minor behind fails, so every client moves with each spec
release; a client that declares a version the spec has not reached, or another major, fails too.

## capabilities.json

Each client repository has `capabilities.json` at its root, matching
[capabilities/capabilities.schema.json](../capabilities/capabilities.schema.json):

```json
{
  "$schema": "https://anypayx.com/docs/client-capabilities/capabilities.schema.json",
  "spec_version": "v0.1",
  "client": { "name": "anypay-php", "language": "php", "version": "0.0.1" },
  "capabilities": {
    "P1": { "level": "MUST", "implemented": true },
    "P11": { "level": "MUST", "implemented": false, "notes": "PHP may omit P11." }
  }
}
```

`capabilities` has one entry per primitive in [capabilities/primitives.json](../capabilities/primitives.json),
which the spec owns. Each entry repeats the spec's `level` (`MUST`, `SHOULD` or `MAY`) and says whether the client
implements it. The full compliant examples are in
[tools/test/fixtures/capabilities](../tools/test/fixtures/capabilities).

The rules, enforced by `tools/capabilities-check.mjs`:

1. `spec_version` equals the spec's current `vX.Y`.
2. Every primitive in `primitives.json` is listed, with the same level, and nothing else is listed.
3. Every `MUST` primitive is implemented.
4. The only exception: a PHP client may leave P11 unimplemented. `primitives.json` cannot grant any other
   exception; its own lint rejects one.

The primitive ids are P1 to P14 plus P9b. Names and levels come from section 1 of `client-libraries-spec.md`.
Entries marked `provisional` still need confirming against that table, and until they are, every primitive is
`MUST`.

## The check in a client's CI

```yaml
jobs:
  capabilities:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "20"
      - uses: anypay/anypay-spec/actions/capabilities-check@<tag-or-commit>
        with:
          manifest: capabilities.json
```

The check uses the spec at the action's ref, so pin the ref to the release the client targets. Bumping the ref is
how a client moves to a new spec release. Locally:

```bash
node ../anypay-spec/tools/capabilities-check.mjs --manifest capabilities.json
```

## Release checklist for the spec

Only Steven tags releases. Automated workers and agents never create, move or push tags.

1. All of `npm test` passes on `main`, and CI is green on the commit to tag.
2. `version` in `package.json` and `info.version` in `openapi/anypay.yaml` are the release version, the
   `## Unreleased` section of `CHANGELOG.md` is renamed to the release, and the generated files are current
   (`npm run codegen`, `npm run catalog`, `npm run openapi:bundle`).
3. Every breaking change since the last tag has a new `.v<N+1>` event type or a major version bump, and
   `npm run events:compat` passes against the last tag.
4. Every client repository has a pull request that moves `spec_version` and the capabilities check ref to the new
   release.
5. Create a signed, annotated tag on that commit and push it: `git tag -s vX.Y.Z -m "anypay-spec vX.Y.Z"`, then
   `git push origin vX.Y.Z`. Check the signature with `git tag -v vX.Y.Z`.
6. Tags are immutable. Fix mistakes in the next release.
