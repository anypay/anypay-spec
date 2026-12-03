#!/usr/bin/env node
// Live API check: sends every operation in openapi/anypay.yaml to a running
// Anypay server (production by default) and checks each answer against the
// spec. See live/README.md.
//
//   node live/run.mjs [--json results.json] [--only id,id]
//
// Environment:
//   ANYPAY_API_URL          server to test (default: the spec's first server)
//   ANYPAY_E2E_EMAIL        test merchant login; must contain "anypayx-e2e"
//   ANYPAY_E2E_PASSWORD
//   ANYPAY_E2E_APP_TOKEN    app token for the /r payment-request routes
//   ANYPAY_LIVE_ALLOW_EMAIL=1  also run routes that send email
//   ANYPAY_LIVE_DELAY_MS    pause between requests (default 500)
import fs from "node:fs";
import { listOperations, loadSpec, makeResponseChecker } from "./lib.mjs";
import { plan, TAG } from "./plan.mjs";

const args = process.argv.slice(2);
const argValue = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const spec = loadSpec();
const operations = new Map(listOperations(spec).map((o) => [o.operationId, o]));
const base = (process.env.ANYPAY_API_URL || spec.servers[0].url).replace(/\/$/, "");
const delayMs = Number(process.env.ANYPAY_LIVE_DELAY_MS ?? 500);
const only = argValue("--only")?.split(",");

// Coverage: the plan and the spec must list the same operations.
const planned = new Set(plan.map((e) => e.id));
const missing = [...operations.keys()].filter((id) => !planned.has(id));
const unknown = [...planned].filter((id) => !operations.has(id));
if (missing.length || unknown.length) {
  console.error(`live/plan.mjs is out of step with the spec. Missing: ${missing.join(", ") || "none"}. Unknown: ${unknown.join(", ") || "none"}.`);
  process.exit(2);
}

const ctx = {
  runId: process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_RUN_ID}-${process.env.GITHUB_RUN_ATTEMPT || 1}` : `local-${Date.now()}`,
  email: process.env.ANYPAY_E2E_EMAIL || undefined,
  password: process.env.ANYPAY_E2E_PASSWORD || undefined,
  appToken: process.env.ANYPAY_E2E_APP_TOKEN || undefined,
  allowEmail: process.env.ANYPAY_LIVE_ALLOW_EMAIL === "1",
};
if (ctx.email && !ctx.email.includes(TAG)) {
  console.error(`Refusing to run: ANYPAY_E2E_EMAIL must be a dedicated test account whose address contains "${TAG}".`);
  process.exit(2);
}

const secrets = () => [ctx.password, ctx.jwt, ctx.token, ctx.appToken].filter((s) => s && s.length > 3);
const redact = (text) => secrets().reduce((t, s) => t.split(s).join("***"), String(text));
const checkResponse = makeResponseChecker(spec);
const results = [];
let consecutiveNetworkErrors = 0;
const HOST_DOWN_AFTER = 3;

function authHeader(auth) {
  switch (auth) {
    case "jwt":
      return ctx.jwt && `Bearer ${ctx.jwt}`;
    case "token":
      return ctx.token && `Basic ${Buffer.from(`${ctx.token}:`).toString("base64")}`;
    case "app":
      return ctx.appToken && `Basic ${Buffer.from(`${ctx.appToken}:`).toString("base64")}`;
    case "password":
      return ctx.email && `Basic ${Buffer.from(`${ctx.email}:${ctx.password}`).toString("base64")}`;
    default:
      return undefined;
  }
}

async function send(entry, operation, req) {
  const url = new URL(base + req.path);
  for (const [k, v] of Object.entries(req.query || {})) url.searchParams.set(k, String(v));
  const headers = { "user-agent": `${TAG} (anypay-spec live check)`, ...(req.headers || {}) };
  const auth = authHeader(req.auth);
  if (auth) headers.authorization = auth;
  if (req.body !== undefined) headers["content-type"] = "application/json";
  const method = req.method || operation.method;
  const label = `${method} ${url.pathname}`;

  if (consecutiveNetworkErrors >= HOST_DOWN_AFTER) {
    return { outcome: "UNREACHABLE", label, detail: `not sent: the last ${HOST_DOWN_AFTER} requests to ${url.host} got no answer` };
  }
  let res;
  try {
    res = await fetch(url, {
      method,
      headers,
      body: req.body === undefined ? undefined : JSON.stringify(req.body),
      redirect: "manual",
      signal: AbortSignal.timeout(20_000),
    });
  } catch (e) {
    consecutiveNetworkErrors++;
    const cause = e.cause?.code || e.cause?.message || e.name;
    return { outcome: "UNREACHABLE", label, detail: `no answer (${cause})` };
  } finally {
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs));
  }
  consecutiveNetworkErrors = 0;

  const contentType = res.headers.get("content-type") || "";
  const text = await res.text();
  let body;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  const expected = entry.expect || null;
  const statusOk = expected ? expected.includes(res.status) : res.status >= 200 && res.status < 300;
  const { problems } = checkResponse(operation, res.status, contentType, body);
  const outcome = statusOk && problems.length === 0 ? "PASS" : "FAIL";
  const parts = [];
  if (!statusOk) parts.push(`expected ${expected ? expected.join(" or ") : "2xx"}, got ${res.status}`);
  parts.push(...problems);
  if (outcome === "FAIL" && body?.message) parts.push(`server said: ${body.message}`);
  else if (outcome === "FAIL" && body?.error) parts.push(`server said: ${typeof body.error === "string" ? body.error : JSON.stringify(body.error)}`);
  return { outcome, label, status: res.status, body, detail: redact(parts.join("; ")) };
}

for (const entry of plan) {
  if (only && !only.includes(entry.id)) continue;
  const operation = operations.get(entry.id);
  const row = { id: entry.id, kind: entry.kind, route: `${operation.method} ${operation.path}`, note: entry.note || "" };

  if (entry.kind === "skip" && !(entry.enableWith && ctx[entry.enableWith])) {
    results.push({ ...row, outcome: "SKIPPED", detail: entry.reason });
    continue;
  }
  const lacking = (entry.needs || []).filter((n) => !ctx[n]);
  if (lacking.length) {
    const why = lacking.map((n) => (["email", "appToken"].includes(n) ? `${n} (secret not set)` : `${n} (an earlier step did not provide it)`));
    results.push({ ...row, outcome: "SKIPPED", detail: `needs ${why.join(", ")}` });
    continue;
  }

  const targets = entry.each ? entry.each(ctx) : [undefined];
  for (const target of targets) {
    const r = await send(entry, operation, entry.request(ctx, target));
    if (r.outcome === "PASS" && entry.after) entry.after(ctx, r.body);
    results.push({ ...row, outcome: r.outcome, status: r.status, label: r.label, detail: r.detail });
  }
}

// ---- Report.
const count = (o) => results.filter((r) => r.outcome === o).length;
const covered = new Set(results.filter((r) => r.outcome !== "SKIPPED").map((r) => r.id));
const summary = `${base}: ${count("PASS")} passed, ${count("FAIL")} failed, ${count("UNREACHABLE")} unreachable, ${count("SKIPPED")} skipped. ${covered.size} of ${operations.size} operations sent.`;
const icon = { PASS: "✅", FAIL: "❌", UNREACHABLE: "🔌", SKIPPED: "⏭️" };

const md = [
  `## Live API check`,
  "",
  summary,
  "",
  "| | Operation | Route | Kind | Status | Detail |",
  "| --- | --- | --- | --- | --- | --- |",
  ...results.map(
    (r) => `| ${icon[r.outcome]} | \`${r.id}\` | \`${r.route}\` | ${r.kind} | ${r.status ?? ""} | ${(r.detail || r.note || "").replace(/\|/g, "\\|")} |`,
  ),
  "",
].join("\n");

for (const r of results) {
  console.log(`${r.outcome.padEnd(11)} ${r.id.padEnd(26)} ${String(r.status ?? "").padEnd(4)} ${r.detail || ""}`);
}
console.log(`\n${summary}`);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
const jsonOut = argValue("--json");
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ base, summary, results }, null, 2));
const mdOut = argValue("--markdown");
if (mdOut) fs.writeFileSync(mdOut, md);

process.exit(count("FAIL") || count("UNREACHABLE") ? 1 : 0);
