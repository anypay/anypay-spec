// Tests for the event-schema compatibility check (issue 8).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { compareSchemas, compareSnapshots, resolveCommon } from "../compat-lib.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLI = path.join(repoRoot, "tools", "compat-events.mjs");

const base = () => ({
  type: "object",
  required: ["invoice"],
  properties: {
    invoice: {
      type: "object",
      required: ["uid", "status"],
      properties: { uid: { type: "string", maxLength: 255 }, status: { enum: ["paid", "confirming"] } },
    },
    account_id: { type: "integer", minimum: 1 },
  },
});
const rules = (a, b) => compareSchemas(a, b).map((p) => p.rule);

test("additive changes pass: new optional field, wider enum, integer to number", () => {
  const next = base();
  next.properties.invoice.properties.external_id = { type: "string" };
  next.properties.invoice.properties.status.enum.push("settled");
  next.properties.account_id.type = "number";
  assert.deepEqual(rules(base(), next), []);
});

const breaking = [
  ["removed", (s) => delete s.properties.account_id],
  ["retyped", (s) => (s.properties.account_id.type = "string")],
  ["required-added", (s) => s.properties.invoice.required.push("external_id")],
  ["enum-narrowed", (s) => (s.properties.invoice.properties.status.enum = ["paid"])],
  ["narrowed", (s) => (s.properties.invoice.properties.uid.maxLength = 10)],
  ["closed", (s) => (s.properties.invoice.additionalProperties = false)],
  ["pattern-changed", (s) => (s.properties.invoice.properties.uid.pattern = "^[A-Z]+$")],
];
for (const [rule, mutate] of breaking) {
  test(`breaking change is reported: ${rule}`, () => {
    const next = base();
    mutate(next);
    assert.ok(rules(base(), next).includes(rule), `${rule}: ${JSON.stringify(compareSchemas(base(), next))}`);
  });
}

test("a change inside common.v1.json is seen through $ref", () => {
  const common = (pattern) => ({ $defs: { Decimal: { type: "string", pattern } } });
  const schema = { type: "object", properties: { amount: { $ref: "common.v1.json#/$defs/Decimal" } } };
  const a = resolveCommon(schema, common("^[0-9]+$"));
  const b = resolveCommon(schema, common("^[0-9]{1,3}$"));
  assert.deepEqual(rules(a, b), ["pattern-changed"]);
});

const snap = (status, schema, extra = []) => ({
  registry: { events: [{ type: "com.anypayx.invoice.paid.v1", schema: "s.json", status }, ...extra] },
  schemas: new Map([["s.json", schema]]),
});

test("only stable and deprecated types are protected; drafts may change freely", () => {
  const broken = base();
  delete broken.properties.account_id;
  assert.equal(compareSnapshots(snap("draft", base()), snap("draft", broken)).length, 0);
  assert.equal(compareSnapshots(snap("stable", base()), snap("stable", broken)).length, 1);
  assert.equal(compareSnapshots(snap("deprecated", base()), snap("deprecated", broken)).length, 1);
});

test("a stable type cannot be removed, go back to draft, or a deprecated one be revived", () => {
  const empty = { registry: { events: [] }, schemas: new Map() };
  assert.deepEqual(compareSnapshots(snap("stable", base()), empty).map((p) => p.rule), ["type-removed"]);
  assert.deepEqual(compareSnapshots(snap("stable", base()), snap("draft", base())).map((p) => p.rule), ["status"]);
  assert.deepEqual(compareSnapshots(snap("deprecated", base()), snap("stable", base())).map((p) => p.rule), ["undeprecated"]);
  assert.equal(compareSnapshots(snap("draft", base()), snap("stable", base())).length, 0, "promotion is fine");
});

function fixtureRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "anypay-compat-"));
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "ignore" });
  fs.mkdirSync(path.join(dir, "events", "schemas"), { recursive: true });
  const write = (status, schema) => {
    fs.writeFileSync(
      path.join(dir, "events", "registry.yaml"),
      `events:\n  - type: com.anypayx.invoice.paid.v1\n    schema: com.anypayx.invoice.paid.v1.json\n    status: ${status}\n`,
    );
    fs.writeFileSync(path.join(dir, "events", "schemas", "com.anypayx.invoice.paid.v1.json"), JSON.stringify(schema));
  };
  git("init", "-q");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "test");
  return { dir, git, write };
}
const runCli = (dir, ...extra) => spawnSync(process.execPath, [CLI, ...extra, dir], { encoding: "utf8" });

test("CLI: passes with no prior tag (first release)", () => {
  const { dir, git, write } = fixtureRepo();
  write("stable", base());
  git("add", "-A");
  git("commit", "-qm", "init");
  const r = runCli(dir);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /no released tag/);
});

test("CLI: fails on a seeded breaking change against the last tag, passes on an additive one", () => {
  const { dir, git, write } = fixtureRepo();
  write("stable", base());
  git("add", "-A");
  git("commit", "-qm", "v1");
  git("tag", "v0.1.0");

  const additive = base();
  additive.properties.invoice.properties.external_id = { type: "string" };
  write("stable", additive);
  assert.equal(runCli(dir).status, 0);

  const breakingSchema = base();
  breakingSchema.properties.invoice.required.push("external_id");
  write("stable", breakingSchema);
  const r = runCli(dir);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /required-added/);
  assert.match(r.stderr, /against v0\.1\.0/);
});
