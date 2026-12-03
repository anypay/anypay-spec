// Compatibility rules for event data schemas (issue 8).
// A stable or deprecated v<N> type may only change in additive ways:
// no removed or retyped field, no new required field, no narrowed enum or const.
// Breaking changes need a new .v<N+1> type.

const COMMON_REF = /^common\.v1\.json#\/\$defs\/(.+)$/;

/** Inline $refs into common.v1.json so a change there is seen in every schema that uses it. */
export function resolveCommon(node, common) {
  if (Array.isArray(node)) return node.map((n) => resolveCommon(n, common));
  if (!node || typeof node !== "object") return node;
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === "$ref" && typeof v === "string" && COMMON_REF.test(v)) {
      const def = common?.$defs?.[COMMON_REF.exec(v)[1]];
      if (def) Object.assign(out, resolveCommon(def, common));
      else out.$ref = v;
    } else {
      out[k] = resolveCommon(v, common);
    }
  }
  return out;
}

const typesOf = (s) => {
  if (s.const !== undefined) return [typeof s.const === "object" && s.const !== null ? "object" : typeof s.const];
  if (s.type === undefined) return null;
  return (Array.isArray(s.type) ? s.type : [s.type]).map((t) => (t === "integer" ? "integer" : t));
};

const valuesOf = (s) => {
  if (s.const !== undefined) return [s.const];
  if (Array.isArray(s.enum)) return s.enum;
  return null;
};

const key = (v) => JSON.stringify(v);

/**
 * Compares two (resolved) schemas. Returns [{path, rule, message}] for every breaking change.
 */
export function compareSchemas(oldS, newS, path = "") {
  const out = [];
  const add = (rule, message) => out.push({ path: path || "/", rule, message });
  if (!oldS || typeof oldS !== "object" || !newS || typeof newS !== "object") return out;

  const ot = typesOf(oldS);
  const nt = typesOf(newS);
  if (ot && nt) {
    const allowed = new Set(nt);
    // integer -> number widens; anything else missing is a retype.
    const lost = ot.filter((t) => !allowed.has(t) && !(t === "integer" && allowed.has("number")));
    if (lost.length) add("retyped", `type ${ot.join("|")} became ${nt.join("|")}`);
  } else if (!ot && nt) {
    add("retyped", `type was unconstrained and became ${nt.join("|")}`);
  }

  const ov = valuesOf(oldS);
  const nv = valuesOf(newS);
  if (nv) {
    if (!ov) add("enum-narrowed", `values were open and became ${nv.map(key).join(", ")}`);
    else {
      const keep = new Set(nv.map(key));
      const dropped = ov.filter((v) => !keep.has(key(v)));
      if (dropped.length) add("enum-narrowed", `removed allowed value(s) ${dropped.map(key).join(", ")}`);
    }
  }

  if (oldS.pattern !== newS.pattern && newS.pattern !== undefined) {
    add("pattern-changed", `pattern ${oldS.pattern ?? "(none)"} became ${newS.pattern}`);
  }
  for (const [k, cmp] of [["minLength", (a, b) => b > a], ["minimum", (a, b) => b > a], ["minItems", (a, b) => b > a],
    ["maxLength", (a, b) => b < a], ["maximum", (a, b) => b < a], ["maxItems", (a, b) => b < a]]) {
    if (newS[k] !== undefined && (oldS[k] === undefined || cmp(oldS[k], newS[k]))) {
      add("narrowed", `${k} ${oldS[k] ?? "(none)"} became ${newS[k]}`);
    }
  }
  if (newS.propertyNames && key(newS.propertyNames) !== key(oldS.propertyNames)) {
    add("narrowed", "propertyNames restriction was added or changed");
  }
  if (newS.additionalProperties === false && oldS.additionalProperties !== false) {
    add("closed", "additionalProperties became false");
  }

  const oreq = new Set(oldS.required || []);
  for (const r of newS.required || []) if (!oreq.has(r)) add("required-added", `new required field "${r}"`);

  const op = oldS.properties || {};
  const np = newS.properties || {};
  for (const name of Object.keys(op)) {
    if (!(name in np)) add("removed", `field "${name}" was removed`);
    else out.push(...compareSchemas(op[name], np[name], `${path}/${name}`));
  }
  if (oldS.items && newS.items) out.push(...compareSchemas(oldS.items, newS.items, `${path}[]`));
  for (const comb of ["oneOf", "anyOf"]) {
    if (Array.isArray(oldS[comb]) && Array.isArray(newS[comb]) && newS[comb].length < oldS[comb].length) {
      add("narrowed", `${comb} lost ${oldS[comb].length - newS[comb].length} branch(es)`);
    }
  }
  if (newS.allOf && key(newS.allOf) !== key(oldS.allOf)) {
    const before = (oldS.allOf || []).length;
    if (newS.allOf.length > before) add("narrowed", "allOf gained a constraint");
    else (oldS.allOf || []).forEach((s, i) => out.push(...compareSchemas(s, newS.allOf[i], `${path}&${i}`)));
  }
  return out;
}

/**
 * Compares two snapshots {registry, schemas: Map(file -> schema)}.
 * Only types that are stable or deprecated in the old snapshot are protected.
 */
export function compareSnapshots(oldSnap, newSnap) {
  const problems = [];
  const newByType = new Map(newSnap.registry.events.map((e) => [e.type, e]));
  const oldCommon = oldSnap.schemas.get("common.v1.json");
  const newCommon = newSnap.schemas.get("common.v1.json");
  for (const ev of oldSnap.registry.events) {
    if (ev.status !== "stable" && ev.status !== "deprecated") continue;
    const now = newByType.get(ev.type);
    if (!now) {
      problems.push({ type: ev.type, path: "/", rule: "type-removed", message: "type was removed from the registry" });
      continue;
    }
    if (ev.status === "deprecated" && now.status !== "deprecated") {
      problems.push({ type: ev.type, path: "/", rule: "undeprecated", message: "a deprecated type cannot come back" });
    }
    if (ev.status === "stable" && now.status === "draft") {
      problems.push({ type: ev.type, path: "/", rule: "status", message: "stable cannot go back to draft" });
    }
    const oldSchema = resolveCommon(oldSnap.schemas.get(ev.schema), oldCommon);
    const newSchema = resolveCommon(newSnap.schemas.get(now.schema), newCommon);
    if (!newSchema) {
      problems.push({ type: ev.type, path: "/", rule: "schema-missing", message: `${now.schema} is missing` });
      continue;
    }
    for (const p of compareSchemas(oldSchema, newSchema)) problems.push({ type: ev.type, ...p });
  }
  return problems;
}
