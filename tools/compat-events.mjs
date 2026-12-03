#!/usr/bin/env node
// Usage: node tools/compat-events.mjs [--base <git ref>] [repo-root]
// Compares events/ in the working tree with a baseline. The baseline is --base, else the
// newest tag matching v*. With no tag (first release) there is nothing to compare and it passes.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { compareSnapshots } from "./compat-lib.mjs";

const require = createRequire(import.meta.url);
const YAML = require("yaml");

const args = process.argv.slice(2);
let base;
const bi = args.indexOf("--base");
if (bi !== -1) base = args.splice(bi, 2)[1];
const root = args[0] ? path.resolve(args[0]) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const git = (...a) => execFileSync("git", a, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

if (!base) {
  try {
    base = git("describe", "--tags", "--abbrev=0", "--match", "v*").trim();
  } catch {
    console.log("events:compat: no released tag (v*) yet; first release, nothing to compare");
    process.exit(0);
  }
}

function snapshotAt(ref) {
  const registry = YAML.parse(git("show", `${ref}:events/registry.yaml`));
  const schemas = new Map();
  for (const name of git("ls-tree", "--name-only", `${ref}:events/schemas`).split("\n").filter((n) => n.endsWith(".json"))) {
    schemas.set(name, JSON.parse(git("show", `${ref}:events/schemas/${name}`)));
  }
  return { registry, schemas };
}

function snapshotHere() {
  const dir = path.join(root, "events", "schemas");
  const registry = YAML.parse(fs.readFileSync(path.join(root, "events", "registry.yaml"), "utf8"));
  const schemas = new Map(
    fs.readdirSync(dir).filter((n) => n.endsWith(".json")).map((n) => [n, JSON.parse(fs.readFileSync(path.join(dir, n), "utf8"))]),
  );
  return { registry, schemas };
}

let old;
try {
  old = snapshotAt(base);
} catch {
  console.error(`events:compat: cannot read events/ at ${base}`);
  process.exit(2);
}
const problems = compareSnapshots(old, snapshotHere());
if (problems.length === 0) {
  console.log(`events:compat OK against ${base}`);
} else {
  console.error(`events:compat: ${problems.length} breaking change(s) against ${base}. Add a new .v<N+1> type instead.\n`);
  for (const p of problems) console.error(`  ${p.type} ${p.path}  [${p.rule}] ${p.message}`);
  process.exit(1);
}
