# anypay-events-check

A check that producer and consumer repositories run in CI against the Anypay event registry
([events/registry.yaml](../events/registry.yaml)). It needs only Node 18 or later.

- **Producers:** every event type passed to an `emit(` or `publish(` call is registered and not deprecated.
- **Consumers:** every type listed in `consumes` is registered. Drift between the manifest and the registry's
  `consumers` lists is reported as a warning, so a type is not deprecated or changed while a consumer still reads
  it, and the registry does not keep listing a consumer that stopped reading it.

Errors fail the run. Warnings fail it only with `strict: true`.

## Manifest

Put `anypay-events.json` at the root of the repository:

```json
{
  "name": "anypay/anypay",
  "emit": {
    "paths": ["src"],
    "languages": ["ts"],
    "patterns": []
  },
  "consumes": ["com.anypayx.invoice.paid.v1"]
}
```

| Field | Meaning |
| --- | --- |
| `name` | The producer or consumer name used in the registry's `producers` and `consumers` lists. Optional; without it there are no drift warnings. |
| `emit.paths` | Files or folders to scan, relative to the manifest. `node_modules`, `vendor`, `target`, `dist`, `build` and `.git` are skipped. Default `.`. |
| `emit.languages` | Any of `go`, `rust`, `ts`, `python`, `php`. Default: all five. |
| `emit.patterns` | Extra regular expressions for your own call sites. Group 1 must capture the event type. |
| `consumes` | Every event type the repository reads. |

Set `emit`, `consumes` or both.

## What counts as an emit

The first argument must be a string literal with the full type. Calls with a variable are reported as warnings,
because they cannot be checked; prefer a literal or a constant named after the type plus an `emit.patterns` entry.

| Language | Files | Matched calls |
| --- | --- | --- |
| Go | `.go` | `bus.Publish(ctx, "com.anypayx.invoice.paid.v1", data)`, `Emit("...", data)` |
| Rust | `.rs` | `bus.emit("com.anypayx.invoice.paid.v1", &data)`, `emit!("...", data)` |
| TypeScript / JavaScript | `.ts`, `.tsx`, `.js`, `.mjs`, `.cjs` | `bus.emit("...", data)`, `emit<T>('...', data)`, `publish(...)` |
| Python | `.py` | `bus.publish("...", data)`, `emit(type="...", data=data)` |
| PHP | `.php` | `$bus->emit('...', $data)`, `Events::publish("...", $data)` |

## GitHub Actions

Pin the action to an anypay-spec commit or, once releases exist, a tag. The registry checked against is the one
at that ref.

```yaml
jobs:
  anypay-events:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: "20"
      - uses: anypay/anypay-spec/actions/events-check@<commit-sha>
        with:
          config: anypay-events.json
          strict: "false"
```

## Running it locally

```bash
git clone https://github.com/anypay/anypay-spec ../anypay-spec
node ../anypay-spec/tools/events-check.mjs --config anypay-events.json
```

Options: `--root <dir>` (where the manifest and paths are, default `.`), `--index <file>` (the registry index,
default anypay-spec's `generated/index.json`), `--strict`.

## Sample manifests

A Go or Rust or TypeScript producer such as the server:

```json
{ "name": "anypay/anypay", "emit": { "paths": ["src"], "languages": ["ts"] } }
```

A PHP consumer such as the WooCommerce plugin:

```json
{ "name": "anypay-woocommerce", "consumes": ["com.anypayx.invoice.paid.v1"] }
```

A Python SDK that both sends test events and reads them:

```json
{
  "name": "anypay-python",
  "emit": { "paths": ["anypayx"], "languages": ["python"] },
  "consumes": ["com.anypayx.invoice.created.v1", "com.anypayx.invoice.paid.v1"]
}
```

Fixture repositories for every language are in
[tools/test/fixtures/events-check](../tools/test/fixtures/events-check), and CI runs the action against them.
