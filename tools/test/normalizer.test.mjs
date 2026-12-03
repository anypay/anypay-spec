// Runs every legacy normalizer vector (vectors/normalizer/*.json) through the reference implementation.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { loadSpec } from "../events-lib.mjs";
import { normalize, SECTIONS, toDecimal } from "../normalizer-lib.mjs";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020");
const addFormats = require("ajv-formats");

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const dir = path.join(repoRoot, "vectors", "normalizer");
const { registry, validateData } = loadSpec(repoRoot);

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const validateVector = ajv.compile(JSON.parse(fs.readFileSync(path.join(dir, "vector.schema.json"), "utf8")));

const files = fs.readdirSync(dir).filter((f) => /^\d{3}-.+\.json$/.test(f)).sort();

test("there are normalizer vectors", () => {
  assert.ok(files.length >= 20, `expected at least 20 vectors, found ${files.length}`);
});

test("every mapped legacy topic is registered and produced by at least one vector", () => {
  const produced = new Set();
  for (const f of files) {
    const v = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    if (v.expected.kind === "event") produced.add(v.expected.type);
  }
  for (const topic of Object.keys(SECTIONS)) {
    const ev = registry.events.find((e) => e.legacy_topic === topic);
    assert.ok(ev, `no registry entry has legacy_topic ${topic}`);
    assert.ok(produced.has(ev.type), `no vector produces ${ev.type}`);
  }
});

for (const f of files) {
  test(`vector ${f}`, () => {
    const v = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
    assert.ok(validateVector(v), `vector file invalid: ${JSON.stringify(validateVector.errors)}`);

    if (v.expected.kind === "event") {
      const ev = registry.events.find((e) => e.type === v.expected.type);
      assert.ok(ev, `${v.expected.type} is not registered`);
      assert.equal(v.expected.dataschema, `${registry.schema_base_url}${ev.schema}`);
      assert.equal(validateData(v.expected.dataschema, v.expected.data), null, "expected data must pass its schema");
    }

    const input = structuredClone(v.input);
    const got = normalize(input, registry, { validate: validateData });
    assert.deepEqual(input, v.input, "normalize must not mutate its input");
    if (v.expected.kind === "error") {
      assert.deepEqual({ kind: got.kind, code: got.code }, v.expected, got.message);
    } else {
      assert.deepEqual(got, v.expected);
    }
  });
}

test("toDecimal writes numbers without exponents", () => {
  const cases = [
    [0, "0"], [-0, "0"], [1, "1"], [0.1, "0.1"], [1e-7, "0.0000001"], [1.5e-10, "0.00000000015"],
    [1e21, "1000000000000000000000"], [1.25e22, "12500000000000000000000"], [-2.5e-8, "-0.000000025"],
    [123456.789, "123456.789"],
  ];
  for (const [n, s] of cases) assert.equal(toDecimal(n, "x"), s, `toDecimal(${n})`);
  assert.equal(toDecimal("0.010", "x"), "0.010", "decimal strings are kept as sent");
  for (const bad of [NaN, Infinity, "1e5", "01", ".5", "", null, true]) {
    assert.throws(() => toDecimal(bad, "x"), { code: "bad-decimal" });
  }
});
