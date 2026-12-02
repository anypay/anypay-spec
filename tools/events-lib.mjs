// Registry, envelope and event-schema checks for events/.
// Used by tools/lint-events.mjs (CLI) and tools/test/*.test.mjs.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020");
const addFormats = require("ajv-formats");
const YAML = require("yaml");

// Small set of irregular past-tense actions. Anything else must end in "ed"
// or be listed in the registry's naming_exceptions.
const IRREGULAR_PAST = new Set([
  "paid", "sent", "set", "built", "lost", "put", "cut", "made", "left", "read", "shown", "begun", "run",
]);

const TYPE_RE = /^com\.anypayx(\.[a-z][a-z0-9]*){2,}\.v[1-9][0-9]*$/;

export const RULES = {
  SCHEMA: "schema",
  PREFIX: "prefix",
  VERSION: "version",
  SHAPE: "shape",
  PAST_TENSE: "past-tense",
  DUPLICATE: "duplicate",
  SCHEMA_VERSION: "schema-version",
  FILE_NAME: "file-name",
  SCHEMA_FILE: "schema-file",
  ID: "id",
  DIALECT: "dialect",
  EXAMPLES: "examples",
  UNREGISTERED: "unregistered-file",
  DEPRECATED: "deprecated",
  VECTORS: "vectors",
  LEGACY_TOPIC: "legacy-topic",
};

function newAjv() {
  const ajv = new Ajv2020({ allErrors: true, strict: true });
  addFormats(ajv);
  return ajv;
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function listJson(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listJson(p));
    else if (entry.name.endsWith(".json")) out.push(p);
  }
  return out.sort();
}

function fmtErrors(errors) {
  return (errors || []).map((e) => `${e.instancePath || "/"} ${e.message}`).join("; ");
}

/**
 * Checks the shape of one event type name. Returns [{rule, message}].
 */
export function lintTypeName(type, naming_exceptions = []) {
  const problems = [];
  if (typeof type !== "string" || !type.startsWith("com.anypayx.")) {
    problems.push({ rule: RULES.PREFIX, message: `${type}: type must start with "com.anypayx."` });
    return problems;
  }
  const m = /\.v(.*)$/.exec(type);
  if (!m || !/^[1-9][0-9]*$/.test(m[1])) {
    problems.push({ rule: RULES.VERSION, message: `${type}: type must end in .v<N> with N a positive integer` });
    return problems;
  }
  if (!TYPE_RE.test(type)) {
    problems.push({
      rule: RULES.SHAPE,
      message: `${type}: expected com.anypayx.<resource>.<action>.v<N> in lowercase`,
    });
    return problems;
  }
  const parts = type.split(".");
  const action = parts[parts.length - 2];
  if (!(action.endsWith("ed") || IRREGULAR_PAST.has(action) || naming_exceptions.includes(action))) {
    problems.push({
      rule: RULES.PAST_TENSE,
      message: `${type}: action "${action}" is not past tense (add it to naming_exceptions only with a justification)`,
    });
  }
  return problems;
}

/**
 * Lints the whole events/ tree under `root`. Returns [{rule, message}].
 */
export function lintEvents(root) {
  const problems = [];
  const add = (rule, message) => problems.push({ rule, message });
  const eventsDir = path.join(root, "events");
  const schemasDir = path.join(eventsDir, "schemas");

  const ajv = newAjv();

  // Meta-schemas: the registry schema and the envelope schema must compile.
  const registrySchema = readJson(path.join(eventsDir, "registry.schema.json"));
  const envelopeSchema = readJson(path.join(eventsDir, "envelope.schema.json"));
  let validateRegistry;
  let validateEnvelope;
  try {
    validateRegistry = ajv.compile(registrySchema);
    validateEnvelope = ajv.compile(envelopeSchema);
  } catch (e) {
    add(RULES.SCHEMA, `registry/envelope schema does not compile: ${e.message}`);
    return problems;
  }

  const registry = YAML.parse(fs.readFileSync(path.join(eventsDir, "registry.yaml"), "utf8"));
  if (!validateRegistry(registry)) {
    add(RULES.SCHEMA, `registry.yaml invalid: ${fmtErrors(validateRegistry.errors)}`);
    return problems;
  }

  const base = registry.schema_base_url;
  const seen = new Set();
  const seenTopics = new Map(); // legacy_topic -> type
  const registeredFiles = new Set(registry.shared_schemas);

  // Load every schema file so $refs between them resolve.
  const schemaFiles = listJson(schemasDir);
  const loaded = new Map(); // file name -> parsed schema
  for (const file of schemaFiles) {
    try {
      loaded.set(path.basename(file), readJson(file));
    } catch (e) {
      add(RULES.SCHEMA, `${path.relative(root, file)}: not valid JSON: ${e.message}`);
    }
  }
  for (const [name, schema] of loaded) {
    if (schema.$id && !ajv.getSchema(schema.$id)) {
      try {
        ajv.addSchema(schema);
      } catch (e) {
        add(RULES.SCHEMA, `${name}: cannot add schema: ${e.message}`);
      }
    }
  }

  for (const ev of registry.events) {
    for (const p of lintTypeName(ev.type, registry.naming_exceptions)) add(p.rule, p.message);

    if (seen.has(ev.type)) add(RULES.DUPLICATE, `${ev.type}: registered more than once`);
    seen.add(ev.type);
    if (ev.legacy_topic !== undefined) {
      if (seenTopics.has(ev.legacy_topic)) {
        add(RULES.LEGACY_TOPIC, `${ev.type}: legacy_topic ${ev.legacy_topic} is already used by ${seenTopics.get(ev.legacy_topic)}`);
      }
      seenTopics.set(ev.legacy_topic, ev.type);
    }

    const vm = /\.v([1-9][0-9]*)$/.exec(ev.type);
    if (vm && Number(vm[1]) !== ev.schema_version) {
      add(RULES.SCHEMA_VERSION, `${ev.type}: schema_version ${ev.schema_version} does not match .v${vm[1]}`);
    }
    if (ev.schema !== `${ev.type}.json`) {
      add(RULES.FILE_NAME, `${ev.type}: schema must be "${ev.type}.json", got "${ev.schema}"`);
    }
    registeredFiles.add(ev.schema);

    const schema = loaded.get(ev.schema);
    if (!schema) {
      add(RULES.SCHEMA_FILE, `${ev.type}: events/schemas/${ev.schema} does not exist`);
      continue;
    }
    if (schema.$schema !== "https://json-schema.org/draft/2020-12/schema") {
      add(RULES.DIALECT, `${ev.schema}: $schema must be https://json-schema.org/draft/2020-12/schema`);
    }
    if (schema.$id !== `${base}${ev.schema}`) {
      add(RULES.ID, `${ev.schema}: $id must be ${base}${ev.schema}, got ${schema.$id}`);
    }
    for (const key of ["title", "description"]) {
      if (!schema[key]) add(RULES.SCHEMA, `${ev.schema}: missing ${key}`);
    }
    if (ev.status === "deprecated" && schema.deprecated !== true) {
      add(RULES.DEPRECATED, `${ev.type}: status is deprecated but the schema lacks "deprecated": true`);
    }

    let validate;
    try {
      validate = ajv.getSchema(schema.$id) || ajv.compile(schema);
    } catch (e) {
      add(RULES.SCHEMA, `${ev.schema}: does not compile: ${e.message}`);
      continue;
    }
    if (!Array.isArray(schema.examples) || schema.examples.length === 0) {
      add(RULES.EXAMPLES, `${ev.schema}: needs at least one entry in "examples"`);
    } else {
      schema.examples.forEach((example, i) => {
        if (!validate(example)) {
          add(RULES.EXAMPLES, `${ev.schema}: examples[${i}] invalid: ${fmtErrors(validate.errors)}`);
        }
      });
    }
  }

  for (const name of loaded.keys()) {
    if (!registeredFiles.has(name)) {
      add(RULES.UNREGISTERED, `events/schemas/${name} is not registered (events or shared_schemas)`);
    }
  }

  // Envelope examples: every JSON file in events/examples must be a valid envelope.
  for (const file of listJson(path.join(eventsDir, "examples"))) {
    const rel = path.relative(root, file);
    const doc = readJson(file);
    if (!validateEnvelope(doc)) {
      add(RULES.EXAMPLES, `${rel}: invalid envelope: ${fmtErrors(validateEnvelope.errors)}`);
    }
  }

  // Event vectors: full envelopes whose data must validate against the registered schema.
  const byDataschema = new Map();
  for (const ev of registry.events) byDataschema.set(`${base}${ev.schema}`, ev);
  for (const file of listJson(path.join(root, "vectors", "events"))) {
    const rel = path.relative(root, file);
    const doc = readJson(file);
    if (!validateEnvelope(doc)) {
      add(RULES.VECTORS, `${rel}: invalid envelope: ${fmtErrors(validateEnvelope.errors)}`);
      continue;
    }
    const ev = byDataschema.get(doc.dataschema);
    if (!ev) {
      add(RULES.VECTORS, `${rel}: dataschema ${doc.dataschema} is not a registered schema`);
      continue;
    }
    if (doc.type !== ev.type) add(RULES.VECTORS, `${rel}: type ${doc.type} does not match ${ev.type}`);
    if (doc.source !== ev.source) add(RULES.VECTORS, `${rel}: source ${doc.source} does not match ${ev.source}`);
    const validate = ajv.getSchema(`${base}${ev.schema}`);
    if (validate && !validate(doc.data)) {
      add(RULES.VECTORS, `${rel}: data invalid: ${fmtErrors(validate.errors)}`);
    }
  }

  return problems;
}

/**
 * Loads the registry and every schema under `root` and returns
 * { registry, validateData(dataschema, data) -> null | string }. Used by the legacy normalizer.
 */
export function loadSpec(root) {
  const eventsDir = path.join(root, "events");
  const registry = YAML.parse(fs.readFileSync(path.join(eventsDir, "registry.yaml"), "utf8"));
  const ajv = newAjv();
  for (const file of listJson(path.join(eventsDir, "schemas"))) ajv.addSchema(readJson(file));
  const validateData = (dataschema, data) => {
    const validate = ajv.getSchema(dataschema);
    if (!validate) return `no schema registered at ${dataschema}`;
    return validate(data) ? null : fmtErrors(validate.errors);
  };
  return { registry, validateData };
}
