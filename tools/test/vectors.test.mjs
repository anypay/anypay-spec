// Validates vectors/http, vectors/uri, vectors/auth and vectors/money (issue 6):
// vector-file schema, self-checking expectations, OpenAPI response shapes and a secrets scan.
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
const vectorsDir = path.join(repoRoot, "vectors");
const FOLDERS = ["http", "uri", "auth", "money"];

const load = (folder) =>
  fs
    .readdirSync(path.join(vectorsDir, folder))
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => ({ file: `${folder}/${f}`, raw: fs.readFileSync(path.join(vectorsDir, folder, f), "utf8") }))
    .map((v) => ({ ...v, doc: JSON.parse(v.raw) }));
const vectors = Object.fromEntries(FOLDERS.map((f) => [f, load(f)]));

const ajv = new Ajv2020({ allErrors: true, strict: true });
addFormats(ajv);
const validateVector = ajv.compile(JSON.parse(fs.readFileSync(path.join(vectorsDir, "vector.schema.json"), "utf8")));

const DECIMAL = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;

// Shortest decimal string that round-trips a JS number, never in exponent notation.
export function canonicalFromNumber(n) {
  if (!Number.isFinite(n)) throw new Error("invalid_decimal");
  let s = String(n);
  const m = /^(-?)(\d)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
  if (m) {
    const [, sign, int, frac = "", expStr] = m;
    const exp = Number(expStr);
    const digits = int + frac;
    if (exp < 0) s = `${sign}0.${"0".repeat(-exp - 1)}${digits}`;
    else s = `${sign}${digits.padEnd(exp + 1, "0")}`;
  }
  return s === "-0" ? "0" : s;
}

test("every folder has at least three vectors and each file matches vector.schema.json", () => {
  for (const folder of FOLDERS) {
    assert.ok(vectors[folder].length >= 3, `${folder} needs at least 3 vectors`);
    for (const { file, doc } of vectors[folder]) {
      assert.ok(validateVector(doc), `${file}: ${JSON.stringify(validateVector.errors)}`);
      assert.equal(doc.kind, folder, `${file}: kind must match its folder`);
    }
  }
});

test("vector ids are unique", () => {
  const ids = FOLDERS.flatMap((f) => vectors[f].map((v) => v.doc.id));
  assert.equal(new Set(ids).size, ids.length);
});

test("auth vectors: Basic base64(username:password)", () => {
  for (const { file, doc } of vectors.auth) {
    const { username, password } = doc.input;
    const expected = `Basic ${Buffer.from(`${username}:${password}`, "utf8").toString("base64")}`;
    assert.equal(doc.expected.value, expected, file);
    if (doc.input.scheme !== "emailPassword") assert.equal(password, "", `${file}: token schemes use an empty password`);
  }
});

test("uri vectors: canonical is pay:?r={base}/r/{uid}", () => {
  for (const { file, doc } of vectors.uri) {
    const { uid, base } = doc.input;
    assert.equal(doc.expected.canonical, `pay:?r=${base}/r/${uid}`, file);
    if (doc.expected.server) assert.ok(doc.expected.server.endsWith(`:?r=${base}/r/${uid}`), file);
  }
});

test("money vectors: decimal round trips", () => {
  for (const { file, doc } of vectors.money) {
    if ("wire" in doc.input) {
      assert.equal(canonicalFromNumber(doc.input.wire), doc.expected.canonical, file);
    } else if (doc.expected.error) {
      assert.equal(DECIMAL.test(doc.input.canonical), false, `${file}: must be rejected`);
    } else {
      assert.ok(DECIMAL.test(doc.input.canonical), file);
      assert.equal(doc.expected.canonical, doc.input.canonical, file);
    }
  }
});

test("http vectors: the operation exists and the response matches its OpenAPI schema", () => {
  const api = YAML.parse(fs.readFileSync(path.join(repoRoot, "openapi", "anypay.yaml"), "utf8"));
  const oa = new Ajv2020({ allErrors: true, strict: false });
  addFormats(oa);
  oa.addSchema({ $id: "openapi", components: api.components }, "openapi");
  const byId = new Map();
  for (const [p, item] of Object.entries(api.paths)) {
    for (const [m, op] of Object.entries(item)) if (op && op.operationId) byId.set(op.operationId, { path: p, method: m, op });
  }
  const rewrite = (node) =>
    JSON.parse(JSON.stringify(node).replaceAll('"#/components/', '"openapi#/components/'));
  for (const { file, doc } of vectors.http) {
    const entry = byId.get(doc.operation);
    assert.ok(entry, `${file}: unknown operationId ${doc.operation}`);
    assert.equal(entry.method.toUpperCase(), doc.request.method, `${file}: method`);
    const pattern = new RegExp(`^${entry.path.replace(/\{[^}]+\}/g, "[^/]+")}$`);
    assert.match(doc.request.path, pattern, `${file}: path`);
    let res = entry.op.responses[String(doc.response.status)];
    if (!res && doc.response.status === 401 && entry.op.security) res = { $ref: "#/components/responses/Unauthorized" };
    assert.ok(res, `${file}: OpenAPI has no ${doc.response.status} response for ${doc.operation}`);
    if (res.$ref) res = api.components.responses[res.$ref.split("/").pop()];
    const schema = res.content?.["application/json"]?.schema;
    if (!schema) continue;
    const validate = oa.compile(rewrite(schema));
    assert.ok(validate(doc.response.body), `${file}: ${JSON.stringify(validate.errors)}`);
  }
});

test("no secrets or real personal data in any vector", () => {
  const files = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".json") && e.name !== "vector.schema.json") files.push(p);
    }
  };
  walk(vectorsDir);
  const rules = [
    [/[A-Za-z0-9._%+-]+@(?!example\.(com|org|net)\b)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/, "email outside example.com/org/net"],
    [/eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/, "JWT"],
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
    [/\b[xt]prv[1-9A-HJ-NP-Za-km-z]{100,}/, "extended private key"],
    [/"(password_hash|secret|access_token|tx_key|view_key|txhex)"\s*:\s*"[^"]+"/, "secret field with a value"],
    [/\b(sk|rk)_(live|test)_[A-Za-z0-9]{10,}/, "API key"],
  ];
  for (const f of files) {
    const text = fs.readFileSync(f, "utf8");
    for (const [re, what] of rules) assert.equal(re.test(text), false, `${path.relative(repoRoot, f)}: contains a ${what}`);
  }
  // Auth vectors must use obviously fake token uids.
  for (const { file, doc } of vectors.auth) {
    if (doc.input.scheme !== "emailPassword") {
      assert.match(doc.input.username, /^(0{8}-0{4}-4000-8000-0{6}[0-9a-f]{6}|[a-z0-9]{1,8})$/, `${file}: use a fake token uid`);
    }
  }
});

test("http vectors: request bodies match the OpenAPI request schema", () => {
  const api = YAML.parse(fs.readFileSync(path.join(repoRoot, "openapi", "anypay.yaml"), "utf8"));
  const oa = new Ajv2020({ allErrors: true, strict: false });
  addFormats(oa);
  oa.addSchema({ $id: "openapi", components: api.components }, "openapi");
  const ops = new Map();
  for (const item of Object.values(api.paths)) for (const op of Object.values(item)) if (op?.operationId) ops.set(op.operationId, op);
  for (const { file, doc } of vectors.http) {
    const schema = ops.get(doc.operation)?.requestBody?.content?.["application/json"]?.schema;
    if (!schema || doc.request.body === undefined) continue;
    const validate = oa.compile(JSON.parse(JSON.stringify(schema).replaceAll('"#/components/', '"openapi#/components/')));
    assert.ok(validate(doc.request.body), `${file}: ${JSON.stringify(validate.errors)}`);
  }
});
