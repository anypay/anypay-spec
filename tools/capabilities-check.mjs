#!/usr/bin/env node
// Checks a client's capabilities.json against this spec (issue 16).
//
//   node tools/capabilities-check.mjs [--manifest capabilities.json] [--spec-root <anypay-spec checkout>]
//
// Fails when:
//   - the manifest does not match capabilities/capabilities.schema.json;
//   - spec_version is not the spec's current vX.Y (a minor behind fails too);
//   - a primitive of the spec is missing, has a different level, or is unknown;
//   - a MUST primitive is not implemented, unless the client's language may
//     omit it (only PHP, and only P11).
// No dependencies beyond Node 18+, so it runs in any client repo.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SPEC_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LANGUAGES = ["typescript", "python", "go", "rust", "php", "swift", "kotlin", "csharp", "cpp"];
const LEVELS = ["MUST", "SHOULD", "MAY"];
const ID = /^P(1[0-4]|[1-9])b?$/;
const VERSION = /^v(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/;

/** The spec's vX.Y, from its package version. */
export function currentSpecVersion(specRoot = SPEC_ROOT) {
  const v = JSON.parse(fs.readFileSync(path.join(specRoot, "package.json"), "utf8")).version;
  const [major, minor] = v.split(".");
  return `v${major}.${minor}`;
}

export function loadPrimitives(specRoot = SPEC_ROOT) {
  return JSON.parse(fs.readFileSync(path.join(specRoot, "capabilities", "primitives.json"), "utf8")).primitives;
}

/** Rules on the spec's own table: unique valid ids and levels, and only P11 may be omitted, only by PHP. */
export function lintPrimitives(primitives) {
  const errors = [];
  const seen = new Set();
  for (const p of primitives) {
    if (!ID.test(p.id)) errors.push(`${p.id}: not a primitive id (P1 to P14, optional b suffix)`);
    if (seen.has(p.id)) errors.push(`${p.id}: listed twice`);
    seen.add(p.id);
    if (!LEVELS.includes(p.level)) errors.push(`${p.id}: level must be MUST, SHOULD or MAY`);
    for (const lang of p.may_omit ?? []) {
      if (p.id !== "P11" || lang !== "php") errors.push(`${p.id}: only PHP may omit a primitive, and only P11`);
    }
  }
  return errors;
}

/** Structural check matching capabilities.schema.json (kept dependency-free). */
function shapeErrors(m) {
  const errors = [];
  if (!m || typeof m !== "object" || Array.isArray(m)) return ["manifest: must be a JSON object"];
  for (const k of Object.keys(m)) {
    if (!["$schema", "spec_version", "client", "capabilities"].includes(k)) errors.push(`manifest: unknown field ${k}`);
  }
  if (typeof m.spec_version !== "string" || !VERSION.test(m.spec_version)) errors.push("spec_version: must look like v1.2");
  if (!m.client || typeof m.client !== "object") errors.push("client: required");
  else {
    if (typeof m.client.name !== "string" || !m.client.name) errors.push("client.name: required");
    if (!LANGUAGES.includes(m.client.language)) errors.push(`client.language: one of ${LANGUAGES.join(", ")}`);
  }
  if (!m.capabilities || typeof m.capabilities !== "object" || Array.isArray(m.capabilities)) {
    errors.push("capabilities: must be an object keyed by primitive id");
  } else {
    for (const [id, c] of Object.entries(m.capabilities)) {
      if (!ID.test(id)) errors.push(`capabilities.${id}: not a primitive id`);
      if (!c || typeof c !== "object") { errors.push(`capabilities.${id}: must be an object`); continue; }
      if (!LEVELS.includes(c.level)) errors.push(`capabilities.${id}.level: MUST, SHOULD or MAY`);
      if (typeof c.implemented !== "boolean") errors.push(`capabilities.${id}.implemented: true or false`);
    }
  }
  return errors;
}

export function checkManifest(manifest, { primitives, specVersion }) {
  const errors = shapeErrors(manifest);
  if (errors.length) return errors;

  if (manifest.spec_version !== specVersion) {
    const [, haveMajor, haveMinor] = VERSION.exec(manifest.spec_version).map(Number);
    const [, wantMajor, wantMinor] = VERSION.exec(specVersion).map(Number);
    if (haveMajor === wantMajor && haveMinor < wantMinor) {
      errors.push(`spec_version: ${manifest.spec_version} is ${wantMinor - haveMinor} minor version(s) behind the spec (${specVersion})`);
    } else {
      errors.push(`spec_version: ${manifest.spec_version} does not match the spec (${specVersion})`);
    }
  }

  const lang = manifest.client.language;
  const known = new Map(primitives.map((p) => [p.id, p]));
  for (const id of Object.keys(manifest.capabilities)) {
    if (!known.has(id)) errors.push(`capabilities.${id}: not a primitive of this spec`);
  }
  for (const p of primitives) {
    const c = manifest.capabilities[p.id];
    if (!c) { errors.push(`capabilities.${p.id}: missing (declare it with implemented true or false)`); continue; }
    if (c.level !== p.level) errors.push(`capabilities.${p.id}: level is ${p.level} in the spec, not ${c.level}`);
    if (p.level === "MUST" && !c.implemented && !(p.may_omit ?? []).includes(lang)) {
      errors.push(`capabilities.${p.id}: MUST primitive is not implemented${p.name ? ` (${p.name})` : ""}`);
    }
  }
  return errors;
}

function main() {
  const args = process.argv.slice(2);
  const opt = (name, def) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : def; };
  const specRoot = path.resolve(opt("--spec-root", SPEC_ROOT));
  const file = path.resolve(opt("--manifest", "capabilities.json"));
  const primitives = loadPrimitives(specRoot);
  const tableErrors = lintPrimitives(primitives);
  if (tableErrors.length) {
    console.error(tableErrors.map((e) => `error spec: ${e}`).join("\n"));
    process.exit(2);
  }
  const specVersion = currentSpecVersion(specRoot);
  const errors = checkManifest(JSON.parse(fs.readFileSync(file, "utf8")), { primitives, specVersion });
  for (const e of errors) console.log(`error ${e}`);
  console.log(`capabilities-check: ${path.basename(file)} against spec ${specVersion}: ${errors.length ? `${errors.length} error(s)` : "ok"}`);
  if (errors.length) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
