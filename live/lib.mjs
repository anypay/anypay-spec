// Shared pieces of the live API check: load the OpenAPI document, list its
// operations, and check a real response against the documented one.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const Ajv2020 = require("ajv/dist/2020");
const addFormats = require("ajv-formats");
const YAML = require("yaml");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const SPEC_PATH = path.join(ROOT, "openapi", "anypay.yaml");

const METHODS = ["get", "put", "post", "delete", "patch"];

export function loadSpec(file = SPEC_PATH) {
  return YAML.parse(fs.readFileSync(file, "utf8"));
}

/** Every operation in the spec: { operationId, method, path, op }. */
export function listOperations(spec) {
  const ops = [];
  for (const [p, item] of Object.entries(spec.paths || {})) {
    for (const m of METHODS) {
      if (item[m]) ops.push({ operationId: item[m].operationId, method: m.toUpperCase(), path: p, op: item[m] });
    }
  }
  return ops;
}

/** JSON-pointer escape for one path segment. */
const esc = (s) => String(s).replace(/~/g, "~0").replace(/\//g, "~1");

/**
 * Builds a checker that tells whether a response matches the spec:
 * the status is documented for the operation, and a JSON body validates
 * against the documented schema for that status.
 */
export function makeResponseChecker(spec) {
  const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: true });
  addFormats(ajv);
  ajv.addSchema(spec, "spec");
  const cache = new Map();

  return function check(operation, status, contentType, body) {
    const responses = operation.op.responses || {};
    const key = responses[String(status)] ? String(status) : responses[`${String(status)[0]}XX`] ? `${String(status)[0]}XX` : responses.default ? "default" : null;
    if (!key) {
      return { documented: false, problems: [`status ${status} is not documented (documented: ${Object.keys(responses).join(", ")})`] };
    }
    const content = responses[key].content || {};
    const isJson = /json/.test(contentType || "");
    const media = content["application/json"];
    if (!media || !media.schema || !isJson || body === undefined) return { documented: true, problems: [] };
    const pointer = `spec#/paths/${esc(operation.path)}/${operation.method.toLowerCase()}/responses/${esc(key)}/content/${esc("application/json")}/schema`;
    let validate = cache.get(pointer);
    if (!validate) {
      validate = ajv.compile({ $ref: pointer });
      cache.set(pointer, validate);
    }
    if (validate(body)) return { documented: true, problems: [] };
    return {
      documented: true,
      problems: validate.errors.slice(0, 5).map((e) => `body${e.instancePath || ""} ${e.message}`),
    };
  };
}
