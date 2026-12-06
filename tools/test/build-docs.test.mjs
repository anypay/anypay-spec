// Tests for the static schemas site (issue 14): internal links resolve and
// every schema is served at its $id.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { buildDocs } from "../build-docs.mjs";

const require = createRequire(import.meta.url);
const YAML = require("yaml");
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const registry = YAML.parse(fs.readFileSync(path.join(repoRoot, "events", "registry.yaml"), "utf8"));
const { files, prefix, siteUrl } = buildDocs(repoRoot);

/** Links in a file, as site paths relative to the root (no fragment or query). */
function links(rel, content) {
  const out = [];
  const raw = rel.endsWith(".html")
    ? [...content.matchAll(/href="([^"]+)"/g)].map((m) => m[1])
    : [...content.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
  for (const href of raw) {
    if (href.startsWith("#")) continue;
    if (href.startsWith(siteUrl)) out.push(path.posix.join(prefix, href.slice(siteUrl.length)));
    else if (/^[a-z]+:/i.test(href)) continue;
    else out.push(path.posix.normalize(path.posix.join(path.posix.dirname(rel), href.split("#")[0])));
  }
  return out;
}

test("every internal link in the HTML pages, CATALOG.md and llms.txt resolves", () => {
  const broken = [];
  for (const [rel, content] of Object.entries(files)) {
    if (!/\.(html|md|txt)$/.test(rel)) continue;
    for (const target of links(rel, content)) if (!(target in files)) broken.push(`${rel} -> ${target}`);
  }
  assert.deepEqual(broken, []);
});

test("every schema is served at its $id, which matches the registry", () => {
  const base = registry.schema_base_url;
  for (const e of registry.events) {
    const rel = `${prefix}/schemas/${e.schema}`;
    assert.ok(files[rel], rel);
    assert.equal(JSON.parse(files[rel]).$id, base + e.schema, rel);
    assert.equal(new URL(base + e.schema).pathname, `/${rel}`);
  }
  for (const [rel, content] of Object.entries(files)) {
    if (rel.includes("/schemas/") && rel !== `${prefix}/schemas/envelope.schema.json`) {
      assert.equal(JSON.parse(content).$id, base + path.basename(rel), rel);
    }
  }
});

test("index, latest, v1, a page per type, llms.txt and CORS headers exist; pages need no JavaScript", () => {
  for (const p of ["index.html", "latest/index.html", "v1/index.html", "llms.txt", "CATALOG.md", "asyncapi.yaml", "openapi.yaml"]) {
    assert.ok(files[`${prefix}/${p}`], p);
  }
  for (const e of registry.events) assert.ok(files[`${prefix}/types/${e.type}.html`], e.type);
  for (const [rel, content] of Object.entries(files)) {
    if (rel.endsWith(".html")) assert.ok(!/<script/i.test(content), `${rel} has a script`);
  }
  assert.match(files._headers, /schemas\/\*\n {2}Access-Control-Allow-Origin: \*/);
  assert.match(files[`${prefix}/llms.txt`], /^# Anypay CloudEvents JSON Schemas\n\n> /);
});
