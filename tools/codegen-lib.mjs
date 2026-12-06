// Input preparation for tools/codegen.mjs (issues 9 and 10).
// Turns the registry, the envelope and the event data schemas into one
// self-contained JSON Schema per generated type, named for code generators.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { resolveCommon } from "./compat-lib.mjs";

const require = createRequire(import.meta.url);
const YAML = require("yaml");

// Keywords that carry no type information for generators. propertyNames is a
// denylist of secret/PII field names; it only rejects input, so dropping it
// does not change the shape of the generated types.
const DROP = new Set(["$schema", "$id", "examples", "propertyNames", "$comment"]);

/** com.anypayx.invoice.paid.v1 -> InvoicePaidV1 */
export function className(type) {
  const parts = type.replace(/^com\.anypayx\./, "").split(".");
  return parts.map((p) => p.replace(/(^|[-_])([a-z0-9])/g, (_, __, c) => c.toUpperCase())).join("");
}

const pascal = (s) => s.replace(/(^|[-_.])([a-zA-Z0-9])/g, (_, __, c) => c.toUpperCase());

/**
 * Drops DROP keywords and names every nested object and enum after its path
 * (InvoicePaidV1 > invoice > status -> InvoicePaidV1InvoiceStatus), so a new
 * type or field never renames an existing generated class.
 */
function prepare(node, name) {
  if (Array.isArray(node)) return node.map((n) => prepare(n, name));
  if (!node || typeof node !== "object") return node;
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (DROP.has(k) || k === "title") continue;
    if (k === "properties") {
      out[k] = Object.fromEntries(Object.entries(v).map(([pk, pv]) => [pk, prepare(pv, name + pascal(pk))]));
    } else if (k === "items") {
      out[k] = prepare(v, name + "Item");
    } else {
      out[k] = prepare(v, name);
    }
  }
  // Generators merge enums with the same values across types and name them
  // after whichever comes first, so a new type could rename an existing enum.
  // Enums and consts become their base type here; the allowed values stay in
  // the doc comment and the JSON Schema still enforces them.
  const values = out.const !== undefined ? [out.const] : out.enum;
  if (Array.isArray(values)) {
    delete out.enum;
    delete out.const;
    const kinds = [...new Set(values.map((v) => (Number.isInteger(v) ? "integer" : typeof v)))];
    if (out.type === undefined && kinds.length === 1) out.type = kinds[0];
    const allowed = `Allowed values: ${values.map((v) => JSON.stringify(v)).join(", ")}.`;
    out.description = out.description ? `${out.description} ${allowed}` : allowed;
  }
  if (out.type === "object") out.title = name;
  return out;
}

/**
 * Returns {types: [{type, name, status, schemaFile}], schemas: {Name: schema}}
 * sorted by type, plus the CloudEvent envelope.
 */
export function loadCodegenInputs(root) {
  const eventsDir = path.join(root, "events");
  const registry = YAML.parse(fs.readFileSync(path.join(eventsDir, "registry.yaml"), "utf8"));
  // common.v1.json refers to its own $defs as "#/$defs/X"; point those at the
  // file so resolveCommon inlines them too.
  const common = JSON.parse(
    fs.readFileSync(path.join(eventsDir, "schemas", "common.v1.json"), "utf8")
      .replaceAll('"#/$defs/', '"common.v1.json#/$defs/'),
  );
  const envelope = JSON.parse(fs.readFileSync(path.join(eventsDir, "envelope.schema.json"), "utf8"));

  const schemas = {};
  const env = prepare(envelope, "CloudEvent");
  // data is any JSON object; the typed payload comes from the per-type class.
  env.properties.data = { type: "object", additionalProperties: true };
  schemas.CloudEvent = env;

  const types = [];
  for (const e of [...registry.events].sort((a, b) => a.type.localeCompare(b.type))) {
    const name = className(e.type);
    const raw = JSON.parse(fs.readFileSync(path.join(eventsDir, "schemas", e.schema), "utf8"));
    schemas[name] = prepare(resolveCommon(raw, common), name);
    types.push({ type: e.type, name, status: e.status, schema: e.schema, producers: e.producers ?? [], consumers: e.consumers ?? [] });
  }
  return { types, schemas };
}
