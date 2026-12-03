#!/usr/bin/env node
// Usage: node tools/normalize-legacy.mjs < message.json
// Reads one legacy webhook body (or bus message) on stdin and prints the normalizer result as JSON.
// Exit code 0 for event, canonical and raw results, 1 for error results.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSpec } from "./events-lib.mjs";
import { normalize } from "./normalizer-lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { registry, validateData } = loadSpec(root);
const input = JSON.parse(fs.readFileSync(0, "utf8"));
const result = normalize(input, registry, { validate: validateData });
console.log(JSON.stringify(result, null, 2));
process.exit(result.kind === "error" ? 1 : 0);
