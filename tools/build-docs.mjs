#!/usr/bin/env node
// Builds the static event schemas site into dist-docs/ (issue 14). dist-docs/
// is build output and is never committed.
//
//   node tools/build-docs.mjs [--out dist-docs]
//
// Layout, under the path of schema_base_url (/docs/cloud-events-json-schemas/):
//   index.html               every event type, no JavaScript
//   latest/index.html        the newest version of each event
//   v<N>/index.html          every .v<N> type
//   types/<type>.html        one page per type: metadata, example, schema
//   schemas/<file>.json      the schema files, served at their $id URLs
//   CATALOG.md, asyncapi.yaml, openapi.yaml, llms.txt
// plus _headers at the site root (CORS and content types for static hosts).
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadEvents } from "./catalog.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const esc = (s) => String(s).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const baseType = (t) => t.replace(/\.v[0-9]+$/, "");

function page({ title, depth, body, specVersion }) {
  const up = "../".repeat(depth);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root { color-scheme: light dark; --fg: #1b1b1f; --bg: #ffffff; --muted: #5c5c66; --line: #e2e2e8; --code: #f5f5f8; --link: #1d4ed8; }
@media (prefers-color-scheme: dark) { :root { --fg: #ececf1; --bg: #121216; --muted: #a0a0ab; --line: #2c2c35; --code: #1c1c22; --link: #8ab4ff; } }
body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
main { max-width: 960px; margin: 0 auto; padding: 24px 16px 64px; }
a { color: var(--link); }
nav { font-size: 14px; color: var(--muted); margin-bottom: 16px; }
nav a { margin-right: 12px; }
h1 { font-size: 28px; margin: 0 0 8px; }
h2 { font-size: 20px; margin-top: 32px; }
p.lead { color: var(--muted); margin-top: 0; }
table { border-collapse: collapse; width: 100%; font-size: 14px; }
th, td { text-align: left; vertical-align: top; padding: 8px; border-bottom: 1px solid var(--line); }
td code, li code { font-size: 13px; }
pre { background: var(--code); padding: 12px; overflow-x: auto; font-size: 13px; border-radius: 6px; }
dl { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; }
dt { color: var(--muted); }
dd { margin: 0; }
.status { font-size: 12px; padding: 1px 6px; border-radius: 4px; border: 1px solid var(--line); }
.table-wrap { overflow-x: auto; }
</style>
</head>
<body>
<main>
<nav><a href="${up}index.html">All events</a><a href="${up}latest/index.html">Latest</a><a href="${up}CATALOG.md">CATALOG.md</a><a href="${up}asyncapi.yaml">AsyncAPI</a><a href="${up}openapi.yaml">OpenAPI</a><a href="${up}llms.txt">llms.txt</a></nav>
${body}
<p class="lead">Spec ${esc(specVersion)}. Generated from <a href="https://github.com/anypay/anypay-spec">anypay/anypay-spec</a>.</p>
</main>
</body>
</html>
`;
}

function typeTable(events, up) {
  const rows = events.map((e) => `<tr><td><a href="${up}types/${esc(e.type)}.html"><code>${esc(e.type)}</code></a></td>`
    + `<td><span class="status">${esc(e.status)}</span></td><td>${esc(e.description)}</td>`
    + `<td><a href="${up}schemas/${esc(e.schema)}">schema</a></td></tr>`).join("\n");
  return `<div class="table-wrap"><table>
<thead><tr><th>Type</th><th>Status</th><th>Description</th><th>JSON Schema</th></tr></thead>
<tbody>
${rows}
</tbody>
</table></div>`;
}

export function buildDocs(root = ROOT) {
  const { registry, events, specVersion } = loadEvents(root);
  const base = new URL(registry.schema_base_url);
  // schema_base_url is <site>/<prefix>/schemas/; the docs live at <prefix>/.
  const prefix = base.pathname.replace(/schemas\/$/, "").replace(/^\/|\/$/g, "");
  const siteUrl = `${base.origin}/${prefix}/`;
  const files = {};
  const put = (rel, content) => { files[path.posix.join(prefix, rel)] = content; };

  const intro = `<h1>Anypay CloudEvents JSON Schemas</h1>
<p class="lead">Every Anypay event is a CloudEvents 1.0 JSON envelope (<a href="schemas/envelope.schema.json">envelope.schema.json</a>)
whose <code>data</code> is described by the schema named in <code>dataschema</code>. Each schema is served at its <code>$id</code>.</p>`;
  put("index.html", page({ title: "Anypay CloudEvents JSON Schemas", depth: 0, specVersion,
    body: `${intro}\n<h2>All events</h2>\n${typeTable(events, "")}` }));

  // latest: newest version per base type.
  const latest = new Map();
  for (const e of events) {
    const k = baseType(e.type);
    if (!latest.has(k) || latest.get(k).schema_version < e.schema_version) latest.set(k, e);
  }
  put("latest/index.html", page({ title: "Latest Anypay events", depth: 1, specVersion,
    body: `<h1>Latest events</h1>\n<p class="lead">The newest version of each event.</p>\n${typeTable([...latest.values()], "../")}` }));
  for (const v of [...new Set(events.map((e) => e.schema_version))].sort()) {
    put(`v${v}/index.html`, page({ title: `Anypay events v${v}`, depth: 1, specVersion,
      body: `<h1>Version ${v} events</h1>\n<p class="lead">Every <code>.v${v}</code> type.</p>\n${typeTable(events.filter((e) => e.schema_version === v), "../")}` }));
  }

  for (const e of events) {
    const versions = events.filter((o) => baseType(o.type) === baseType(e.type))
      .map((o) => `<a href="${esc(o.type)}.html">v${o.schema_version}</a> (${esc(o.status)})`).join(", ");
    const body = `<h1><code>${esc(e.type)}</code></h1>
<p class="lead">${esc(e.schemaJson.description ?? e.description)}</p>
<dl>
<dt>Status</dt><dd>${esc(e.status)}</dd>
<dt>Fires when</dt><dd>${esc(e.fires_when)}</dd>
<dt>Source</dt><dd><code>${esc(e.source)}</code></dd>
<dt>Subject</dt><dd>${esc(e.subject)}</dd>
<dt>Legacy topic</dt><dd>${e.legacy_topic ? `<code>${esc(e.legacy_topic)}</code>` : "none"}</dd>
<dt>Producers</dt><dd>${esc(e.producers?.join(", ") || "none")}</dd>
<dt>Consumers</dt><dd>${esc(e.consumers?.join(", ") || "none")}</dd>
<dt>Versions</dt><dd>${versions}</dd>
<dt>Schema</dt><dd><a href="../schemas/${esc(e.schema)}">${esc(registry.schema_base_url + e.schema)}</a></dd>
<dt>Generated class</dt><dd><code>${esc(e.name)}</code></dd>
</dl>
<h2>Example</h2>
<pre>${esc(JSON.stringify(e.example, null, 2))}</pre>
<h2>Data schema</h2>
<pre>${esc(JSON.stringify(e.schemaJson, null, 2))}</pre>`;
    put(`types/${e.type}.html`, page({ title: e.type, depth: 1, specVersion, body }));
  }

  // Raw schema files, unchanged, at their $id paths.
  const schemaDir = path.join(root, "events", "schemas");
  for (const f of fs.readdirSync(schemaDir).filter((f) => f.endsWith(".json")).sort()) {
    put(`schemas/${f}`, fs.readFileSync(path.join(schemaDir, f), "utf8"));
  }
  put("schemas/envelope.schema.json", fs.readFileSync(path.join(root, "events", "envelope.schema.json"), "utf8"));

  // CATALOG.md links are relative to events/ in the repo; point them at the site layout.
  put("CATALOG.md", fs.readFileSync(path.join(root, "events", "CATALOG.md"), "utf8")
    .replaceAll("](envelope.schema.json)", "](schemas/envelope.schema.json)")
    .replaceAll("](../generated/asyncapi.yaml)", "](asyncapi.yaml)"));
  put("asyncapi.yaml", fs.readFileSync(path.join(root, "generated", "asyncapi.yaml"), "utf8"));
  put("openapi.yaml", fs.readFileSync(path.join(root, "generated", "openapi.bundled.yaml"), "utf8"));

  const llms = [
    "# Anypay CloudEvents JSON Schemas",
    "",
    `> Every Anypay event is a CloudEvents 1.0 structured JSON envelope whose data is described by a JSON Schema (draft 2020-12). Spec ${specVersion}. Types are named com.anypayx.<resource>.<action>.v<N>; amounts are decimal strings; the payment id is txid.`,
    "",
    "## Docs",
    "",
    `- [Event catalog](${siteUrl}CATALOG.md): every type with status, producers, consumers and an example`,
    `- [AsyncAPI 3.1](${siteUrl}asyncapi.yaml): channels and messages for every event`,
    `- [OpenAPI 3.1](${siteUrl}openapi.yaml): the REST API and event webhooks, bundled`,
    `- [Envelope schema](${siteUrl}schemas/envelope.schema.json): the CloudEvents envelope`,
    "",
    "## Event schemas",
    "",
    ...events.map((e) => `- [${e.type}](${registry.schema_base_url}${e.schema}): ${e.status}. ${e.description}`),
    "",
    "## Optional",
    "",
    `- [Shared definitions](${registry.schema_base_url}common.v1.json): Decimal, InvoiceUid, Chain, Currency, TxId and more`,
    "- [Source repository](https://github.com/anypay/anypay-spec): registry, schemas, vectors and generators",
    "",
  ].join("\n");
  put("llms.txt", llms);

  files["_headers"] = [
    `/${prefix}/schemas/*`,
    "  Access-Control-Allow-Origin: *",
    "  Content-Type: application/schema+json",
    `/${prefix}/*.yaml`,
    "  Access-Control-Allow-Origin: *",
    "  Content-Type: application/yaml",
    `/${prefix}/llms.txt`,
    "  Content-Type: text/plain; charset=utf-8",
    "",
  ].join("\n");
  return { files, prefix, siteUrl };
}

function main() {
  const i = process.argv.indexOf("--out");
  const out = path.resolve(ROOT, i > 0 ? process.argv[i + 1] : "dist-docs");
  fs.rmSync(out, { recursive: true, force: true });
  const { files } = buildDocs();
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(out, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  console.log(`build-docs: wrote ${Object.keys(files).length} files to ${path.relative(ROOT, out) || out}/.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
