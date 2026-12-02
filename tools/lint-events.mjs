#!/usr/bin/env node
// Usage: node tools/lint-events.mjs [repo-root]
import path from "node:path";
import { fileURLToPath } from "node:url";
import { lintEvents } from "./events-lib.mjs";

const root = process.argv[2] ? path.resolve(process.argv[2]) : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const problems = lintEvents(root);
if (problems.length === 0) {
  console.log("events:lint OK");
} else {
  for (const p of problems) console.error(`[${p.rule}] ${p.message}`);
  console.error(`events:lint failed with ${problems.length} problem(s)`);
  process.exit(1);
}
