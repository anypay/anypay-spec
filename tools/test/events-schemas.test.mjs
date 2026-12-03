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

test("the registry has the six invoice and payment v1 events and the server events", () => {
  const types = registry.events.map((e) => e.type);
  for (const t of SIX) assert.ok(types.includes(t), t);
  assert.equal(types.length, SIX.length + 8);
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

const SERVER_EVENTS = [
  "com.anypayx.price.updated.v1",
  "com.anypayx.payment.reverted.v1",
  "com.anypayx.address.set.v1",
  "com.anypayx.address.removed.v1",
  "com.anypayx.account.created.v1",
  "com.anypayx.refund.paid.v1",
  "com.anypayx.webhook.sent.v1",
  "com.anypayx.webhook.failed.v1",
];

test("every server event example validates", () => {
  for (const type of SERVER_EVENTS) {
    const v = validatorFor(type);
    assert.ok(v, `${type} is registered`);
    assert.ok(v(example(type)), `${type}: ${JSON.stringify(v.errors)}`);
  }
});

test("server events never carry secrets or personal data from the server rows", () => {
  const leaks = [
    ["com.anypayx.address.set.v1", (d) => (d.address.view_key = "secret")],
    ["com.anypayx.address.set.v1", (d) => (d.address.paymail = "someone@example.com")],
    ["com.anypayx.address.removed.v1", (d) => (d.address.address = "1BoatSLRHtKNngkdXEeobR76b53LETtpyT")],
    ["com.anypayx.account.created.v1", (d) => (d.email = "someone@example.com")],
    ["com.anypayx.webhook.sent.v1", (d) => (d.webhook.url = "https://example.com/hook?key=secret")],
    ["com.anypayx.webhook.failed.v1", (d) => (d.webhook.response_body = "{}")],
    ["com.anypayx.payment.reverted.v1", (d) => (d.payment.txhex = "00")],
    ["com.anypayx.payment.reverted.v1", (d) => (d.invoice.secret = "s")],
    ["com.anypayx.refund.paid.v1", (d) => (d.refund.address = "1BoatSLRHtKNngkdXEeobR76b53LETtpyT")],
  ];
  for (const [type, mutate] of leaks) {
    const doc = example(type);
    mutate(doc);
    assert.equal(validatorFor(type)(doc), false, `${type} must reject ${JSON.stringify(doc)}`);
  }
});

test("price.updated uses decimal strings and allows a null 24h change", () => {
  const v = validatorFor("com.anypayx.price.updated.v1");
  const doc = example("com.anypayx.price.updated.v1");
  assert.equal(v({ price: { ...doc.price, value: 52.31 } }), false, "number value");
  assert.ok(v({ price: { ...doc.price, change_24hr: null } }));
});

test("payment.reverted leaves the invoice unpaid and the payment failed", () => {
  const v = validatorFor("com.anypayx.payment.reverted.v1");
  const doc = example("com.anypayx.payment.reverted.v1");
  assert.equal(v({ ...doc, invoice: { ...doc.invoice, status: "paid" } }), false);
  assert.equal(v({ ...doc, payment: { ...doc.payment, status: "confirmed" } }), false);
});

test("invoice.external_id is an optional string on the invoice and payment events", () => {
  for (const type of [...SIX, "com.anypayx.payment.reverted.v1"]) {
    const v = validatorFor(type);
    const doc = example(type);
    doc.invoice.external_id = "wc-order-1042";
    assert.ok(v(doc), `${type}: ${JSON.stringify(v.errors)}`);
    doc.invoice.external_id = 1042;
    assert.equal(v(doc), false, `${type}: external_id must be a string`);
  }
});

test("decision D-5: payment.failed is deprecated in the registry and its schema", () => {
  const entry = registry.events.find((e) => e.type === "com.anypayx.payment.failed.v1");
  assert.equal(entry.status, "deprecated");
  assert.equal(validatorFor("com.anypayx.payment.failed.v1").schema.deprecated, true);
  assert.notEqual(registry.events.find((e) => e.type === "com.anypayx.payment.reverted.v1").status, "deprecated");
});

test("the five core types are stable (D-1 to D-4 settled)", () => {
  for (const t of ["invoice.created", "invoice.paid", "invoice.cancelled", "payment.confirming", "payment.confirmed"]) {
    assert.equal(registry.events.find((e) => e.type === `com.anypayx.${t}.v1`).status, "stable", t);
  }
});
