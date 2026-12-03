import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020");
const addFormats = require("ajv-formats");
const YAML = require("yaml");

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const schemasDir = path.join(repoRoot, "events", "schemas");
const registry = YAML.parse(fs.readFileSync(path.join(repoRoot, "events", "registry.yaml"), "utf8"));

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
for (const f of fs.readdirSync(schemasDir)) {
  ajv.addSchema(JSON.parse(fs.readFileSync(path.join(schemasDir, f), "utf8")));
}
const validatorFor = (type) => ajv.getSchema(`${registry.schema_base_url}${type}.json`);
const example = (type) => structuredClone(validatorFor(type).schema.examples[0]);

const SIX = [
  "com.anypayx.invoice.created.v1",
  "com.anypayx.invoice.paid.v1",
  "com.anypayx.invoice.cancelled.v1",
  "com.anypayx.payment.confirming.v1",
  "com.anypayx.payment.confirmed.v1",
  "com.anypayx.payment.failed.v1",
];

test("the registry has the six invoice and payment v1 events", () => {
  assert.deepEqual(registry.events.map((e) => e.type).sort(), [...SIX].sort());
});

test("every example validates and requires invoice.uid", () => {
  for (const type of SIX) {
    const v = validatorFor(type);
    assert.ok(v(example(type)), `${type}: ${JSON.stringify(v.errors)}`);
    const doc = example(type);
    delete doc.invoice.uid;
    assert.equal(v(doc), false, `${type} must require invoice.uid`);
  }
});

test("account_id and app_id are optional integers", () => {
  for (const type of SIX) {
    const v = validatorFor(type);
    const doc = example(type);
    delete doc.account_id;
    delete doc.app_id;
    assert.ok(v(doc), type);
    assert.equal(v({ ...doc, account_id: "1177" }), false, `${type}: account_id must be an integer`);
  }
});

test("decision hash vs txid: payment events require txid and reject hash-only payments", () => {
  for (const type of SIX.filter((t) => t !== "com.anypayx.invoice.created.v1" && t !== "com.anypayx.invoice.cancelled.v1")) {
    const v = validatorFor(type);
    const doc = example(type);
    doc.payment.hash = doc.payment.txid;
    delete doc.payment.txid;
    assert.equal(v(doc), false, `${type} must not accept hash in place of txid`);
  }
});

test("decision quote: amount is a decimal string, value is not accepted", () => {
  const v = validatorFor("com.anypayx.invoice.created.v1");
  const doc = example("com.anypayx.invoice.created.v1");
  assert.equal(v({ ...doc, invoice: { ...doc.invoice, quote: { value: "0.01", currency: "BTC" } } }), false);
  assert.equal(v({ ...doc, invoice: { ...doc.invoice, quote: { amount: 0.01, currency: "BTC" } } }), false, "number");
  assert.equal(v({ ...doc, invoice: { ...doc.invoice, quote: { amount: "1e-2", currency: "BTC" } } }), false, "exponent");
  assert.ok(v({ ...doc, invoice: { ...doc.invoice, quote: { amount: "3550.22", currency: "USD" } } }));
});

test("status values per event", () => {
  const set = (type, mutate) => {
    const doc = example(type);
    mutate(doc);
    return validatorFor(type)(doc);
  };
  assert.equal(set("com.anypayx.invoice.created.v1", (d) => (d.invoice.status = "paid")), false);
  assert.equal(set("com.anypayx.invoice.cancelled.v1", (d) => (d.invoice.status = "unpaid")), false);
  assert.equal(set("com.anypayx.payment.confirmed.v1", (d) => (d.payment.status = "confirming")), false);
  assert.equal(set("com.anypayx.payment.failed.v1", (d) => (d.payment.status = "confirmed")), false);
  assert.equal(set("com.anypayx.payment.confirming.v1", (d) => (d.invoice.status = "paid")), false);
  assert.ok(set("com.anypayx.invoice.paid.v1", (d) => (d.invoice.status = "confirming")));
});

test("payment.confirmed requires the confirmation block", () => {
  const v = validatorFor("com.anypayx.payment.confirmed.v1");
  const doc = example("com.anypayx.payment.confirmed.v1");
  delete doc.confirmation;
  assert.equal(v(doc), false);
  const doc2 = example("com.anypayx.payment.confirmed.v1");
  doc2.confirmation.height = "693756";
  assert.equal(v(doc2), false);
});
