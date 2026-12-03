import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const YAML = require("yaml");

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const doc = YAML.parse(fs.readFileSync(path.join(repoRoot, "openapi", "anypay.yaml"), "utf8"));
const METHODS = ["get", "put", "post", "delete", "patch", "head", "options"];
const operations = Object.entries(doc.paths).flatMap(([p, item]) =>
  METHODS.filter((m) => item[m]).map((m) => ({ id: `${m.toUpperCase()} ${p}`, op: item[m] })),
);

test("the document is OpenAPI 3.1", () => {
  assert.match(doc.openapi, /^3\.1\.\d+$/);
});

test("every operation names its server route as x-source file:line", () => {
  assert.ok(operations.length > 0);
  for (const { id, op } of operations) {
    assert.match(String(op["x-source"]), /^[A-Za-z0-9_/.-]+\.ts:[1-9][0-9]*$/, `${id} needs x-source`);
  }
});

test("operationIds are unique", () => {
  const ids = operations.map(({ op }) => op.operationId);
  assert.equal(new Set(ids).size, ids.length);
});

test("x-anypay-unknown is always the boolean true", () => {
  const walk = (node, where) => {
    if (node && typeof node === "object") {
      if ("x-anypay-unknown" in node) assert.equal(node["x-anypay-unknown"], true, where);
      for (const [k, v] of Object.entries(node)) walk(v, `${where}/${k}`);
    }
  };
  walk(doc, "#");
});

test("the auth schemes match the server strategies", () => {
  const s = doc.components.securitySchemes;
  assert.deepEqual(Object.keys(s).sort(), ["accessToken", "appToken", "bearerJwt", "emailPassword"]);
  assert.equal(s.accessToken.scheme, "basic");
  assert.equal(s.bearerJwt.scheme, "bearer");
});

test("request amounts accept a decimal string or a number; POST /r template is an array", () => {
  const s = doc.components.schemas;
  const branches = s.RequestAmount.oneOf.map((b) => b.type).sort();
  assert.deepEqual(branches, ["number", "string"]);
  assert.match("100", new RegExp(s.RequestAmount.oneOf.find((b) => b.type === "string").pattern));
  assert.equal(s.CreateInvoiceRequest.properties.amount.$ref, "#/components/schemas/RequestAmount");
  assert.equal(s.CreatePaymentRequest.properties.template.type, "array");
});
