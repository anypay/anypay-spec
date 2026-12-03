import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lintEvents, lintTypeName, RULES } from "../events-lib.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const BASE = "https://anypayx.com/docs/cloud-events-json-schemas/schemas/";

// Builds a throwaway repo layout with the real registry/envelope schemas and a custom registry.
function fixture({ registry, schemas = {}, vectors = {}, examples = {} }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "anypay-spec-"));
  fs.mkdirSync(path.join(root, "events", "schemas"), { recursive: true });
  fs.mkdirSync(path.join(root, "events", "examples"), { recursive: true });
  fs.mkdirSync(path.join(root, "vectors", "events"), { recursive: true });
  for (const f of ["registry.schema.json", "envelope.schema.json"]) {
    fs.copyFileSync(path.join(repoRoot, "events", f), path.join(root, "events", f));
  }
  fs.writeFileSync(path.join(root, "events", "registry.yaml"), registry);
  for (const [name, doc] of Object.entries(schemas)) {
    fs.writeFileSync(path.join(root, "events", "schemas", name), JSON.stringify(doc));
  }
  for (const [name, doc] of Object.entries(vectors)) {
    fs.writeFileSync(path.join(root, "vectors", "events", name), JSON.stringify(doc));
  }
  for (const [name, doc] of Object.entries(examples)) {
    fs.writeFileSync(path.join(root, "events", "examples", name), JSON.stringify(doc));
  }
  return root;
}

function registryYaml(events, extra = "") {
  const items = events
    .map(
      (e) => `  - type: ${e.type}
    source: ${e.source ?? "/anypay/api"}
    subject: invoice uid
    producers: [anypay/anypay]
    consumers: []
    schema: ${e.schema ?? `${e.type}.json`}
    schema_version: ${e.schema_version ?? 1}
    status: ${e.status ?? "draft"}
    description: test event
    fires_when: in a test`,
    )
    .join("\n");
  return `schema_base_url: ${BASE}
naming_exceptions: ${extra || "[]"}
shared_schemas: []
events:${items ? "\n" + items : " []"}
`;
}

function schemaFor(type, overrides = {}) {
  return {
    $schema: "https://json-schema.org/draft/2020-12/schema",
    $id: `${BASE}${type}.json`,
    title: type,
    description: "test",
    type: "object",
    required: ["uid"],
    properties: { uid: { type: "string" } },
    examples: [{ uid: "abc" }],
    ...overrides,
  };
}

const GOOD = "com.anypayx.invoice.created.v1";
const rules = (problems) => problems.map((p) => p.rule);

test("the real repo lints clean", () => {
  assert.deepEqual(lintEvents(repoRoot), []);
});

test("a well-formed registry entry lints clean", () => {
  const root = fixture({ registry: registryYaml([{ type: GOOD }]), schemas: { [`${GOOD}.json`]: schemaFor(GOOD) } });
  assert.deepEqual(lintEvents(root), []);
});

test("rule prefix: type must start with com.anypayx.", () => {
  assert.deepEqual(rules(lintTypeName("org.example.invoice.created.v1")), [RULES.PREFIX]);
  assert.deepEqual(rules(lintTypeName("anypay.invoice.created.v1")), [RULES.PREFIX]);
  assert.deepEqual(rules(lintTypeName("com.anypay.invoice.created.v1")), [RULES.PREFIX], "the old com.anypay namespace is rejected");
});

test("rule version: type must end in .v<N>", () => {
  assert.deepEqual(rules(lintTypeName("com.anypayx.invoice.created")), [RULES.VERSION]);
  assert.deepEqual(rules(lintTypeName("com.anypayx.invoice.created.v0")), [RULES.VERSION]);
  assert.deepEqual(rules(lintTypeName("com.anypayx.invoice.created.v1.1")), [RULES.VERSION]);
});

test("rule shape: needs a resource and an action in lowercase", () => {
  assert.deepEqual(rules(lintTypeName("com.anypayx.created.v1")), [RULES.SHAPE]);
  assert.deepEqual(rules(lintTypeName("com.anypayx.Invoice.created.v1")), [RULES.SHAPE]);
});

test("rule past-tense: actions must be past tense", () => {
  assert.deepEqual(rules(lintTypeName("com.anypayx.invoice.create.v1")), [RULES.PAST_TENSE]);
  assert.deepEqual(rules(lintTypeName("com.anypayx.payment.confirming.v1")), [RULES.PAST_TENSE]);
  assert.deepEqual(lintTypeName("com.anypayx.invoice.paid.v1"), []);
  assert.deepEqual(lintTypeName("com.anypayx.invoice.cancelled.v1"), []);
});

test("naming_exceptions allow a listed non-past action", () => {
  assert.deepEqual(lintTypeName("com.anypayx.payment.confirming.v1", ["confirming"]), []);
  const type = "com.anypayx.payment.confirming.v1";
  const root = fixture({
    registry: registryYaml([{ type }], "[confirming]"),
    schemas: { [`${type}.json`]: schemaFor(type) },
  });
  assert.deepEqual(lintEvents(root), []);
});

test("lintEvents reports a bad name from the registry", () => {
  const type = "com.anypayx.invoice.create.v1";
  const root = fixture({ registry: registryYaml([{ type }]), schemas: { [`${type}.json`]: schemaFor(type) } });
  assert.deepEqual(rules(lintEvents(root)), [RULES.PAST_TENSE]);
});

test("rule duplicate: a type may be registered once", () => {
  const root = fixture({
    registry: registryYaml([{ type: GOOD }, { type: GOOD }]),
    schemas: { [`${GOOD}.json`]: schemaFor(GOOD) },
  });
  assert.ok(rules(lintEvents(root)).includes(RULES.DUPLICATE));
});

test("rule schema-version: schema_version must match .v<N>", () => {
  const root = fixture({
    registry: registryYaml([{ type: GOOD, schema_version: 2 }]),
    schemas: { [`${GOOD}.json`]: schemaFor(GOOD) },
  });
  assert.deepEqual(rules(lintEvents(root)), [RULES.SCHEMA_VERSION]);
});

test("rule file-name: schema file must be <type>.json", () => {
  const root = fixture({
    registry: registryYaml([{ type: GOOD, schema: "invoice-created.json" }]),
    schemas: { "invoice-created.json": schemaFor(GOOD, { $id: `${BASE}invoice-created.json` }) },
  });
  assert.deepEqual(rules(lintEvents(root)), [RULES.FILE_NAME]);
});

test("rule schema-file: the schema file must exist", () => {
  const root = fixture({ registry: registryYaml([{ type: GOOD }]) });
  assert.deepEqual(rules(lintEvents(root)), [RULES.SCHEMA_FILE]);
});

test("rule id: $id must be schema_base_url plus the file name", () => {
  const root = fixture({
    registry: registryYaml([{ type: GOOD }]),
    schemas: { [`${GOOD}.json`]: schemaFor(GOOD, { $id: "https://example.com/other.json" }) },
  });
  assert.deepEqual(rules(lintEvents(root)), [RULES.ID]);
});

test("rule dialect: schemas must be draft 2020-12", () => {
  const root = fixture({
    registry: registryYaml([{ type: GOOD }]),
    schemas: { [`${GOOD}.json`]: schemaFor(GOOD, { $schema: "http://json-schema.org/draft-07/schema#" }) },
  });
  assert.ok(rules(lintEvents(root)).includes(RULES.DIALECT));
});

test("rule examples: examples are required and must validate", () => {
  const none = fixture({
    registry: registryYaml([{ type: GOOD }]),
    schemas: { [`${GOOD}.json`]: schemaFor(GOOD, { examples: [] }) },
  });
  assert.deepEqual(rules(lintEvents(none)), [RULES.EXAMPLES]);
  const bad = fixture({
    registry: registryYaml([{ type: GOOD }]),
    schemas: { [`${GOOD}.json`]: schemaFor(GOOD, { examples: [{ nope: 1 }] }) },
  });
  assert.deepEqual(rules(lintEvents(bad)), [RULES.EXAMPLES]);
});

test("rule unregistered-file: every schema file is registered", () => {
  const root = fixture({
    registry: registryYaml([]),
    schemas: { [`${GOOD}.json`]: schemaFor(GOOD) },
  });
  assert.deepEqual(rules(lintEvents(root)), [RULES.UNREGISTERED]);
});

test("rule deprecated: deprecated entries need deprecated:true in the schema", () => {
  const root = fixture({
    registry: registryYaml([{ type: GOOD, status: "deprecated" }]),
    schemas: { [`${GOOD}.json`]: schemaFor(GOOD) },
  });
  assert.deepEqual(rules(lintEvents(root)), [RULES.DEPRECATED]);
});

test("rule schema: registry.yaml is validated against registry.schema.json", () => {
  const root = fixture({
    registry: registryYaml([{ type: GOOD, source: "/not-anypay/api" }]),
    schemas: { [`${GOOD}.json`]: schemaFor(GOOD) },
  });
  assert.deepEqual(rules(lintEvents(root)), [RULES.SCHEMA]);
});

test("rule vectors: event vectors validate against the registered schema", () => {
  const envelope = (data) => ({
    specversion: "1.0",
    id: "evt_1",
    source: "/anypay/api",
    type: GOOD,
    time: "2026-12-02T21:15:00Z",
    dataschema: `${BASE}${GOOD}.json`,
    data,
  });
  const ok = fixture({
    registry: registryYaml([{ type: GOOD }]),
    schemas: { [`${GOOD}.json`]: schemaFor(GOOD) },
    vectors: { "ok.json": envelope({ uid: "abc" }) },
  });
  assert.deepEqual(lintEvents(ok), []);
  const bad = fixture({
    registry: registryYaml([{ type: GOOD }]),
    schemas: { [`${GOOD}.json`]: schemaFor(GOOD) },
    vectors: { "bad.json": envelope({ uid: 5 }) },
  });
  assert.deepEqual(rules(lintEvents(bad)), [RULES.VECTORS]);
});

// Envelope schema
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020");
const addFormats = require("ajv-formats");
const envelopeValidator = () => {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  return ajv.compile(JSON.parse(fs.readFileSync(path.join(repoRoot, "events", "envelope.schema.json"), "utf8")));
};
const validEnvelope = () => JSON.parse(fs.readFileSync(path.join(repoRoot, "events", "examples", "envelope.example.json"), "utf8"));

test("envelope: the example validates", () => {
  const v = envelopeValidator();
  assert.ok(v(validEnvelope()), JSON.stringify(v.errors));
});

test("envelope: required attributes", () => {
  const v = envelopeValidator();
  for (const key of ["specversion", "id", "source", "type", "time", "data"]) {
    const doc = validEnvelope();
    delete doc[key];
    assert.equal(v(doc), false, `missing ${key} must fail`);
  }
});

test("envelope: specversion, datacontenttype and type shape are enforced", () => {
  const v = envelopeValidator();
  assert.equal(v({ ...validEnvelope(), specversion: "0.3" }), false);
  assert.equal(v({ ...validEnvelope(), datacontenttype: "text/plain" }), false);
  assert.equal(v({ ...validEnvelope(), type: "invoice.created" }), false);
});

test("envelope: actor must never be a raw email", () => {
  const v = envelopeValidator();
  assert.equal(v({ ...validEnvelope(), actor: "steven@example.com" }), false);
  assert.equal(v({ ...validEnvelope(), actor: "user:steven@example.com" }), false);
  assert.equal(v({ ...validEnvelope(), actor: "user:acct_1177" }), true);
  assert.equal(v({ ...validEnvelope(), actor: "agent:grok" }), true);
});

test("envelope: traceparent must be W3C format", () => {
  const v = envelopeValidator();
  assert.equal(v({ ...validEnvelope(), traceparent: "abc" }), false);
  assert.equal(v({ ...validEnvelope(), traceparent: "00-00000000000000000000000000000000-00f067aa0ba902b7-01" }), false);
});

test("rule legacy-topic: a legacy_topic may map to one type only", () => {
  const other = "com.anypayx.invoice.updated.v1";
  const yaml = registryYaml([{ type: GOOD }, { type: other }]).replace(
    /( {2}- type: (com\.anypayx\.invoice\.(created|updated)\.v1)\n)/g,
    "$1    legacy_topic: invoice.created\n",
  );
  const root = fixture({
    registry: yaml,
    schemas: { [`${GOOD}.json`]: schemaFor(GOOD), [`${other}.json`]: schemaFor(other) },
  });
  assert.deepEqual(rules(lintEvents(root)), [RULES.LEGACY_TOPIC]);
});
