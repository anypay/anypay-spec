// Tests for anypay-events-check (issue 13), run against fixture repos.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { check, LANGUAGES } from "../events-check.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIX = path.join(repoRoot, "tools", "test", "fixtures", "events-check");
const CLI = path.join(repoRoot, "tools", "events-check.mjs");
const index = JSON.parse(fs.readFileSync(path.join(repoRoot, "generated", "index.json"), "utf8"));
const run = (fixture, ...args) => spawnSync(process.execPath, [CLI, "--root", path.join(FIX, fixture), ...args], { encoding: "utf8" });
const load = (fixture) => ({ root: path.join(FIX, fixture), config: JSON.parse(fs.readFileSync(path.join(FIX, fixture, "anypay-events.json"), "utf8")), index });

test("producer fixture: registered emits in all five languages pass", () => {
  const r = check(load("producer-ok"));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, []);
  const files = new Set(r.emitted.map((e) => path.extname(e.file)));
  for (const ext of [".go", ".rs", ".ts", ".py", ".php"]) assert.ok(files.has(ext), ext);
  assert.equal(run("producer-ok").status, 0);
  assert.ok(Object.keys(LANGUAGES).length === 5);
});

test("producer fixture: unregistered and deprecated emits fail, with file and line", () => {
  const r = run("producer-bad");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /error src\/events\.ts:2: emits com\.anypayx\.invoice\.exploded\.v1, which is not in the Anypay event registry/);
  assert.match(r.stdout, /error src\/events\.ts:3: emits com\.anypayx\.payment\.failed\.v1, which is deprecated/);
  assert.match(r.stdout, /error src\/legacy\.go:4: emits com\.anypayx\.invoice\.paid\.v9/);
  assert.match(r.stdout, /warning src\/events\.ts:4: emit\/publish with a non-literal type \(type\)/);
});

test("consumer fixture: a manifest of registered types passes", () => {
  assert.equal(run("consumer-ok").status, 0);
});

test("consumer fixture: unregistered type fails; deprecated type and registry drift warn", () => {
  const r = run("consumer-bad");
  assert.equal(r.status, 1);
  assert.match(r.stdout, /error consumes: com\.anypayx\.invoice\.exploded\.v1 is not in the Anypay event registry/);
  assert.match(r.stdout, /warning consumes: com\.anypayx\.payment\.failed\.v1 is deprecated/);
  assert.match(r.stdout, /warning registry: lists anypay-cli as a consumer of com\.anypayx\.invoice\.created\.v1, but consumes does not/);
});

test("--strict fails on warnings alone", () => {
  const { config } = load("consumer-ok");
  const r = check({ root: repoRoot, config: { ...config, consumes: [...config.consumes, "com.anypayx.payment.failed.v1"] }, index });
  assert.deepEqual(r.errors, []);
  assert.equal(r.warnings.length, 1);
  assert.equal(run("producer-bad", "--strict").status, 1);
});

test("a manifest with neither emit nor consumes is an error", () => {
  assert.deepEqual(check({ root: repoRoot, config: { name: "x" }, index }).errors, ["config: set emit, consumes or both"]);
});
