# Generated event types

Do not edit anything in this folder by hand. `npm run codegen` (tools/codegen.mjs) writes it from
`events/registry.yaml`, `events/envelope.schema.json` and `events/schemas/`, and CI fails when the committed files
are stale (`npm run codegen:check`). Change the schemas or the generator, then regenerate and commit.

## What is here

`asyncapi.yaml` is the AsyncAPI 3.1 description of every event, written by `npm run catalog` (tools/catalog.mjs)
together with `events/CATALOG.md`.

One file per language with a class for the CloudEvents envelope (`CloudEvent`) and one for the `data` of every
registered event type. [index.json](index.json) maps each event type to its class, status and schema file.

| Language | File | Namespace or package | Parse and serialize |
| --- | --- | --- | --- |
| TypeScript | `ts/events.ts` | module | `Convert.toInvoicePaidV1(json)`, `Convert.invoicePaidV1ToJson(v)` |
| Python 3.9+ | `python/anypayx/events.py` | `anypayx.events` | `invoice_paid_v1_from_dict(d)`, `invoice_paid_v1_to_dict(v)` |
| Go | `go/events.go` | `anypayevents` | `UnmarshalInvoicePaidV1(b)`, `v.Marshal()` |
| Rust (serde) | `rust/events.rs` | module | `serde_json::from_str::<InvoicePaidV1>(s)` |
| PHP 7.4+ | `php/Events.php` | `Anypay\Client\Events` | `InvoicePaidV1::from($stdClass)`, `$v->to()` |
| Swift (Codable) | `swift/Events.swift` | module | `try InvoicePaidV1(data: d)`, `try v.jsonData()` |
| Kotlin (Jackson) | `kotlin/Events.kt` | `com.anypayx.anypay.events` | `InvoicePaidV1.fromJson(s)`, `v.toJson()` |
| C# (System.Text.Json) | `csharp/Events.cs` | `Anypay.Events` | `InvoicePaidV1.FromJson(s)`, `v.ToJson()` |
| C++17 (nlohmann/json) | `cpp/anypay_events.hpp` | `anypay::events` | `json::parse(s).get<InvoicePaidV1>()` |

Parse the envelope with `CloudEvent`, then parse its `data` with the class for its `type` from index.json.

## Class names

- An event type's class drops the `com.anypayx.` prefix and joins the rest in PascalCase:
  `com.anypayx.invoice.paid.v1` is `InvoicePaidV1`.
- A nested object is named after its path: `invoice` in `InvoicePaidV1` is `InvoicePaidV1Invoice`. Adding a type or
  a field never renames an existing class.
- Enums and consts are generated as their base type (usually string) with the allowed values in the doc comment.
  Generators merge enums that have the same values across types, so a new type could otherwise rename an enum. The
  JSON Schema still enforces the values; validate against it when you need that.
- Every parser accepts fields it does not know, because v1 schemas may gain optional fields.

## Generator

All nine languages use [quicktype](https://github.com/glideapps/quicktype), pinned in `package.json`. One generator
keeps names, optional fields and doc comments the same in every language, and covers PHP, Swift, Kotlin, C# and C++,
which the per-language tools named in issue 9 (`json-schema-to-typescript`, `datamodel-code-generator`) do not. It runs
with `--no-enums`, `--no-combine-classes`, `--no-maps` and with date, UUID and stringified number or boolean
detection off, so decimal amounts and times stay strings. The PHP output gets the namespace and null defaults for
missing optional fields; the Kotlin mapper is set to ignore unknown fields.

## Smoke tests

`npm run codegen:smoke` builds a small program per language that parses every vector in `vectors/events/` and
`events/examples/`, serializes it back and checks the round trip, with and without an unknown field added. It skips
a language whose toolchain is not installed unless you name it (`npm run codegen:smoke -- php go`). CI runs all nine,
with PHP 7.4.
