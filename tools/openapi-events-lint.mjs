#!/usr/bin/env node
// Checks that openapi/anypay.yaml describes events only by $ref to the event
// schema files (issue 12):
//   1. every registered type has a webhook whose payload refs the envelope and
//      its own data schema file, and there is no webhook for an unknown type;
//   2. no object written inline in the OpenAPI file has the same set of fields
//      as the envelope or an object in an event data schema (a copied shape).
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { resolveCommon } from "./compat-lib.mjs";
import { className } from "./codegen-lib.mjs";

const require = createRequire(import.meta.url);
const YAML = require("yaml");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ENVELOPE_REF = "../events/envelope.schema.json";

/** Property-name signature of an object schema with at least two properties. */
function signature(node) {
  if (!node || typeof node !== "object" || !node.properties) return null;
  const keys = Object.keys(node.properties).sort();
  return keys.length >= 2 ? keys.join(",") : null;
}

function walk(node, visit, at) {
  if (Array.isArray(node)) node.forEach((n, i) => walk(n, visit, `${at}/${i}`));
  else if (node && typeof node === "object") {
    visit(node, at);
    for (const [k, v] of Object.entries(node)) walk(v, visit, `${at}/${k}`);
  }
}

export function lintOpenApiEvents(root = ROOT, api = null) {
  const problems = [];
  const registry = YAML.parse(fs.readFileSync(path.join(root, "events", "registry.yaml"), "utf8"));
  const doc = api ?? YAML.parse(fs.readFileSync(path.join(root, "openapi", "anypay.yaml"), "utf8"));
  const common = JSON.parse(fs.readFileSync(path.join(root, "events", "schemas", "common.v1.json"), "utf8")
    .replaceAll('"#/$defs/', '"common.v1.json#/$defs/'));
  const envelope = JSON.parse(fs.readFileSync(path.join(root, "events", "envelope.schema.json"), "utf8"));

  // 1. Webhooks.
  const webhooks = doc.webhooks ?? {};
  const types = new Set(registry.events.map((e) => e.type));
  for (const t of Object.keys(webhooks)) {
    if (!types.has(t)) problems.push(`webhooks/${t}: not a registered event type`);
  }
  const deref = (ref) => {
    const m = /^#\/components\/(pathItems|schemas)\/(.+)$/.exec(ref ?? "");
    return m ? doc.components?.[m[1]]?.[m[2]] : undefined;
  };
  for (const e of registry.events) {
    const where = `webhooks/${e.type}`;
    const item = webhooks[e.type]?.$ref ? deref(webhooks[e.type].$ref) : webhooks[e.type];
    if (!item) {
      problems.push(`${where}: missing (add a webhook for every registered type, see ${className(e.type)}Webhook)`);
      continue;
    }
    const bodySchema = item.post?.requestBody?.content?.["application/cloudevents+json"]?.schema;
    const event = bodySchema?.$ref ? deref(bodySchema.$ref) : bodySchema;
    const parts = event?.allOf ?? [];
    if (!parts.some((p) => p.$ref === ENVELOPE_REF)) problems.push(`${where}: payload must allOf $ref ${ENVELOPE_REF}`);
    const own = parts.find((p) => p.properties);
    if (own?.properties?.type?.const !== e.type) problems.push(`${where}: payload type must be const ${e.type}`);
    const dataRef = `../events/schemas/${e.schema}`;
    if (own?.properties?.data?.$ref !== dataRef) problems.push(`${where}: payload data must be $ref ${dataRef}`);
  }

  // 2. Copied shapes.
  const eventShapes = new Map();
  const envSig = signature(envelope);
  if (envSig) eventShapes.set(envSig, "events/envelope.schema.json");
  for (const e of registry.events) {
    const s = resolveCommon(JSON.parse(fs.readFileSync(path.join(root, "events", "schemas", e.schema), "utf8")), common);
    walk(s, (node, at) => {
      const sig = signature(node);
      if (sig && !eventShapes.has(sig)) eventShapes.set(sig, `events/schemas/${e.schema}#${at || "/"}`);
    }, "");
  }
  walk(doc, (node, at) => {
    const sig = signature(node);
    if (sig && eventShapes.has(sig)) {
      problems.push(`openapi/anypay.yaml#${at}: same fields as ${eventShapes.get(sig)}; $ref the event schema instead of copying it`);
    }
  }, "");
  return problems;
}

function main() {
  const problems = lintOpenApiEvents();
  if (problems.length) {
    console.error(problems.join("\n"));
    process.exit(1);
  }
  console.log("openapi:events: every event is a $ref to its schema file and no event shape is copied.");
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
