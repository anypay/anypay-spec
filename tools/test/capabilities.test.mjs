// Tests for spec_version and the client capability manifest (issue 16).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { checkManifest, currentSpecVersion, lintPrimitives, loadPrimitives } from "../capabilities-check.mjs";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020");
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIX = path.join(repoRoot, "tools", "test", "fixtures", "capabilities");
const read = (f) => JSON.parse(fs.readFileSync(path.join(FIX, f), "utf8"));
const primitives = loadPrimitives(repoRoot);
// Fixtures are written for v0.2; the version rule is tested separately against the live version.
const ctx = { primitives, specVersion: "v0.2" };

test("spec_version is vX.Y from the package version", () => {
  const v = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")).version;
  assert.equal(currentSpecVersion(repoRoot), `v${v.split(".").slice(0, 2).join(".")}`);
});

test("the primitives table covers P1 to P14 and only PHP may omit, only P11", () => {
  assert.deepEqual(lintPrimitives(primitives), []);
  const ids = primitives.map((p) => p.id);
  for (let i = 1; i <= 14; i++) assert.ok(ids.includes(`P${i}`), `P${i}`);
  assert.deepEqual(primitives.filter((p) => p.may_omit).map((p) => [p.id, p.may_omit]), [["P11", ["php"]]]);
  assert.deepEqual(lintPrimitives([{ id: "P10", level: "MUST", may_omit: ["php"] }]), ["P10: only PHP may omit a primitive, and only P11"]);
  assert.deepEqual(lintPrimitives([{ id: "P11", level: "MUST", may_omit: ["go"] }]), ["P11: only PHP may omit a primitive, and only P11"]);
});

test("every fixture matches capabilities.schema.json", () => {
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  const validate = ajv.compile(JSON.parse(fs.readFileSync(path.join(repoRoot, "capabilities", "capabilities.schema.json"), "utf8")));
  for (const f of fs.readdirSync(FIX)) assert.ok(validate(read(f)), `${f}: ${JSON.stringify(validate.errors)}`);
});

test("compliant manifests pass, including PHP without P11", () => {
  assert.deepEqual(checkManifest(read("compliant-php.json"), ctx), []);
  assert.deepEqual(checkManifest(read("compliant-go.json"), ctx), []);
});

test("three seeded violations fail", () => {
  assert.deepEqual(checkManifest(read("violation-missing-must.json"), ctx), ["capabilities.P5: MUST primitive is not implemented (invoices: get)"]);
  assert.deepEqual(checkManifest(read("violation-minor-behind.json"), ctx), ["spec_version: v0.1 is 1 minor version(s) behind the spec (v0.2)"]);
  assert.deepEqual(checkManifest(read("violation-php-omits-p10.json"), ctx), ["capabilities.P10: MUST primitive is not implemented"]);
});

test("a Go client may not omit P11; missing, unknown and re-levelled primitives fail", () => {
  const m = read("compliant-go.json");
  m.capabilities.P11.implemented = false;
  delete m.capabilities.P14;
  m.capabilities.P3b = { level: "MAY", implemented: false };
  m.capabilities.P2.level = "SHOULD";
  const errors = checkManifest(m, ctx);
  assert.ok(errors.includes("capabilities.P11: MUST primitive is not implemented"));
  assert.ok(errors.includes("capabilities.P14: missing (declare it with implemented true or false)"));
  assert.ok(errors.some((e) => e === "capabilities.P3b: not a primitive of this spec"));
  assert.ok(errors.includes("capabilities.P2: level is MUST in the spec, not SHOULD"));
});

test("a manifest ahead of the spec or on another major fails", () => {
  const m = read("compliant-go.json");
  assert.match(checkManifest({ ...m, spec_version: "v0.3" }, ctx)[0], /does not match the spec \(v0\.2\)/);
  assert.match(checkManifest({ ...m, spec_version: "v1.2" }, ctx)[0], /does not match/);
  assert.match(checkManifest({ ...m, spec_version: "0.2" }, ctx)[0], /must look like v1\.2/);
});
