#!/usr/bin/env node
// Validates generated/asyncapi.yaml with the AsyncAPI parser and its built-in
// rules (issue 11). Errors and warnings fail; info and hints are printed.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { Parser } from "@asyncapi/parser";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020");
const addFormats = require("ajv-formats");
const YAML = require("yaml");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SEVERITY = ["error", "warning", "info", "hint"];

/** The parser does not check message examples, so validate each against its payload schema. */
function exampleErrors(doc) {
  const ajv = new Ajv2020({ strict: false, allErrors: true });
  addFormats(ajv);
  ajv.addSchema(doc, "asyncapi");
  const out = [];
  for (const [name, msg] of Object.entries(doc.components?.messages ?? {})) {
    const validate = ajv.getSchema(`asyncapi#/components/messages/${name}/payload`);
    for (const [i, ex] of (msg.examples ?? []).entries()) {
      if (!validate(ex.payload)) {
        out.push({
          severity: "error",
          code: "message-example-invalid",
          path: `components.messages.${name}.examples.${i}.payload`,
          message: validate.errors.map((e) => `${e.instancePath || "/"} ${e.message}`).join("; "),
        });
      }
    }
  }
  return out;
}

export async function lintAsyncApi(text) {
  const { document, diagnostics } = await new Parser().parse(text);
  const all = diagnostics.map((d) => ({ severity: SEVERITY[d.severity], code: d.code, path: d.path.join("."), message: d.message }));
  if (document) all.push(...exampleErrors(YAML.parse(text)));
  return { ok: !!document && !all.some((d) => d.severity === "error" || d.severity === "warning"), diagnostics: all };
}

async function main() {
  const file = process.argv[2] ?? path.join(ROOT, "generated", "asyncapi.yaml");
  const { ok, diagnostics } = await lintAsyncApi(fs.readFileSync(file, "utf8"));
  for (const d of diagnostics) console.log(`${d.severity} ${d.code} ${d.path}: ${d.message}`);
  if (!ok) {
    console.error(`asyncapi:lint: ${path.relative(ROOT, file)} has errors or warnings`);
    process.exit(1);
  }
  console.log(`asyncapi:lint: ${path.relative(ROOT, file)} is valid`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
