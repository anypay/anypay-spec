#!/usr/bin/env node
// anypay-events-check (issue 13): the check producer and consumer repos run in
// their CI against the Anypay event registry.
//
//   node tools/events-check.mjs [--config anypay-events.json] [--root .] [--index generated/index.json] [--strict]
//
// Check 1 (producers): every event type passed to an emit/publish call in the
//   configured source paths is registered and not deprecated.
// Check 2 (consumers): every type in `consumes` is registered. Drift between
//   the manifest and the registry's consumers list is reported, so a type is
//   not deprecated while a consumer still reads it (or the registry still
//   lists a consumer that stopped reading it).
//
// No dependencies beyond Node 18+, so it runs in any repo. Errors exit 1;
// warnings exit 0 unless --strict. See docs/events-check.md.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_INDEX = path.resolve(HERE, "..", "generated", "index.json");

const TYPE = "com\\.anypayx(?:\\.[a-z][a-z0-9]*){2,}\\.v[1-9][0-9]*";
const Q = "[\"'`]";

/**
 * Built-in call-site patterns per language. Group 1 is the event type. Each
 * matches emit(...) or publish(...) (also as a method, e.g. bus.emit) whose
 * first argument is a string literal.
 */
export const LANGUAGES = {
  go: { ext: [".go"], patterns: [`\\b(?:[Ee]mit|[Pp]ublish)\\s*\\(\\s*(?:ctx\\s*,\\s*)?${Q}(${TYPE})${Q}`] },
  rust: { ext: [".rs"], patterns: [`\\b(?:emit|publish)!?\\s*\\(\\s*(?:&\\s*)?"(${TYPE})"`] },
  ts: { ext: [".ts", ".tsx", ".js", ".mjs", ".cjs"], patterns: [`\\b(?:emit|publish)\\s*(?:<[^>]*>)?\\s*\\(\\s*${Q}(${TYPE})${Q}`] },
  python: { ext: [".py"], patterns: [`\\b(?:emit|publish)\\s*\\(\\s*(?:type\\s*=\\s*)?[rRbBuU]?${Q}(${TYPE})${Q}`] },
  php: { ext: [".php"], patterns: [`(?:->|::|\\b)(?:emit|publish)\\s*\\(\\s*${Q}(${TYPE})${Q}`] },
};

// Calls whose first argument is not a literal; reported so a dynamic type is
// not silently skipped.
const DYNAMIC = /(?:->|::|\.|\b)(?:emit|publish)!?\s*(?:<[^>]*>)?\s*\(\s*(?:ctx\s*,\s*)?([A-Za-z_$][\w$.]*)\s*[,)]/g;

const SKIP_DIRS = new Set(["node_modules", "vendor", "target", ".git", "dist", "build", "__pycache__", ".venv"]);

function listFiles(dir, exts) {
  if (!fs.existsSync(dir)) return [];
  if (fs.statSync(dir).isFile()) return [dir];
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (!SKIP_DIRS.has(e.name)) out.push(...listFiles(path.join(dir, e.name), exts));
    } else if (exts.some((x) => e.name.endsWith(x))) {
      out.push(path.join(dir, e.name));
    }
  }
  return out.sort();
}

const lineOf = (text, index) => text.slice(0, index).split("\n").length;

/** Finds emitted types: [{type, file, line}] plus dynamic call sites. */
export function scanEmits(root, emit) {
  const langs = emit.languages ?? Object.keys(LANGUAGES);
  const found = [];
  const dynamic = [];
  for (const lang of langs) {
    const def = LANGUAGES[lang];
    if (!def) throw new Error(`unknown language "${lang}"; known: ${Object.keys(LANGUAGES).join(", ")}`);
    const patterns = [...def.patterns, ...(emit.patterns ?? [])].map((p) => new RegExp(p, "g"));
    for (const p of emit.paths ?? ["."]) {
      for (const file of listFiles(path.resolve(root, p), def.ext)) {
        const text = fs.readFileSync(file, "utf8");
        const rel = path.relative(root, file).split(path.sep).join("/");
        for (const re of patterns) {
          for (const m of text.matchAll(re)) found.push({ type: m[1], file: rel, line: lineOf(text, m.index) });
        }
        for (const m of text.matchAll(DYNAMIC)) {
          if (!["true", "false", "null", "nil", "None"].includes(m[1])) {
            dynamic.push({ expr: m[1], file: rel, line: lineOf(text, m.index) });
          }
        }
      }
    }
  }
  return { found, dynamic };
}

/** Runs both checks. Returns {errors: [], warnings: [], emitted: [...]} */
export function check({ root, config, index }) {
  const errors = [];
  const warnings = [];
  const types = new Map(index.types.map((t) => [t.type, t]));
  const name = config.name;

  let emitted = [];
  if (config.emit) {
    const { found, dynamic } = scanEmits(root, config.emit);
    emitted = found;
    for (const e of found) {
      const t = types.get(e.type);
      const at = `${e.file}:${e.line}`;
      if (!t) errors.push(`${at}: emits ${e.type}, which is not in the Anypay event registry`);
      else if (t.status === "deprecated") errors.push(`${at}: emits ${e.type}, which is deprecated`);
      else if (name && !t.producers.includes(name)) {
        warnings.push(`${at}: emits ${e.type}, but the registry does not list ${name} as a producer`);
      }
    }
    for (const d of dynamic) {
      warnings.push(`${d.file}:${d.line}: emit/publish with a non-literal type (${d.expr}); cannot check it`);
    }
  }

  if (config.consumes) {
    if (!Array.isArray(config.consumes)) errors.push("consumes: must be a list of event types");
    const consumes = new Set(Array.isArray(config.consumes) ? config.consumes : []);
    for (const type of consumes) {
      const t = types.get(type);
      if (!t) errors.push(`consumes: ${type} is not in the Anypay event registry`);
      else if (t.status === "deprecated") warnings.push(`consumes: ${type} is deprecated; move to its replacement`);
      else if (name && !t.consumers.includes(name)) {
        warnings.push(`consumes: ${type}: the registry does not list ${name} as a consumer; add it to events/registry.yaml`);
      }
    }
    if (name) {
      for (const t of index.types) {
        if (t.consumers.includes(name) && !consumes.has(t.type)) {
          warnings.push(`registry: lists ${name} as a consumer of ${t.type}, but consumes does not; remove ${name} from it in events/registry.yaml before ${t.type} is deprecated or changed`);
        }
      }
    }
  }

  if (!config.emit && !config.consumes) errors.push("config: set emit, consumes or both");
  return { errors, warnings, emitted };
}

function parseArgs(argv) {
  const out = { config: "anypay-events.json", root: ".", index: DEFAULT_INDEX, strict: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--strict") out.strict = true;
    else if (["--config", "--root", "--index"].includes(a)) out[a.slice(2)] = argv[++i];
    else throw new Error(`unknown argument ${a}`);
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = path.resolve(args.root);
  const configPath = path.resolve(root, args.config);
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const index = JSON.parse(fs.readFileSync(args.index, "utf8"));
  const { errors, warnings, emitted } = check({ root, config, index });
  for (const w of warnings) console.log(`warning ${w}`);
  for (const e of errors) console.log(`error ${e}`);
  const fail = errors.length || (args.strict && warnings.length);
  console.log(`anypay-events-check: ${emitted.length} emit call(s), ${config.consumes?.length ?? 0} consumed type(s), `
    + `${errors.length} error(s), ${warnings.length} warning(s)${fail ? "" : ", ok"}`);
  if (fail) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
