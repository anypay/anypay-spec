// Tests for event webhooks in the OpenAPI file and the bundle (issue 12).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { lintOpenApiEvents } from "../openapi-events-lint.mjs";
import { bundle, BUNDLE } from "../openapi-bundle.mjs";

const require = createRequire(import.meta.url);
const YAML = require("yaml");
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const api = () => YAML.parse(fs.readFileSync(path.join(repoRoot, "openapi", "anypay.yaml"), "utf8"));

test("every registered type is a webhook that $refs its schema file", () => {
  assert.deepEqual(lintOpenApiEvents(repoRoot), []);
});

test("a missing webhook, a wrong data ref and an unknown type are reported", () => {
  const doc = api();
  delete doc.webhooks["com.anypayx.invoice.paid.v1"];
  doc.components.schemas.InvoiceCreatedV1Event.allOf[1].properties.data.$ref = "../events/schemas/com.anypayx.invoice.paid.v1.json";
  doc.webhooks["com.anypayx.invoice.exploded.v1"] = { $ref: "#/components/pathItems/InvoicePaidV1Webhook" };
  const problems = lintOpenApiEvents(repoRoot, doc).join("\n");
  assert.match(problems, /webhooks\/com\.anypayx\.invoice\.paid\.v1: missing/);
  assert.match(problems, /webhooks\/com\.anypayx\.invoice\.created\.v1: payload data must be \$ref/);
  assert.match(problems, /webhooks\/com\.anypayx\.invoice\.exploded\.v1: not a registered event type/);
});

test("an event shape copied inline into the OpenAPI file is reported", () => {
  const doc = api();
  doc.components.schemas.CopiedPayment = {
    type: "object",
    properties: { chain: { type: "string" }, currency: { type: "string" }, txid: { type: "string" }, status: { type: "string" } },
  };
  const problems = lintOpenApiEvents(repoRoot, doc).join("\n");
  assert.match(problems, /components\/schemas\/CopiedPayment: same fields as events\/schemas\//);
});

test("the committed bundle is current, has the event schemas inline and no $id", () => {
  const text = bundle(repoRoot);
  assert.equal(fs.readFileSync(path.join(repoRoot, BUNDLE), "utf8"), text, "run npm run openapi:bundle");
  const doc = YAML.parse(text);
  assert.ok(!/\$id:/.test(text), "embedded schemas must not keep $id");
  assert.ok(!/\.\.\/events\//.test(text), "bundle must not ref files");
  assert.ok(!Object.keys(doc.components.schemas).some((k) => /-[0-9]+$/.test(k)), "no Redocly -N suffixes");
  assert.equal(Object.keys(doc.webhooks).length, YAML.parse(fs.readFileSync(path.join(repoRoot, "events", "registry.yaml"), "utf8")).events.length);
});
