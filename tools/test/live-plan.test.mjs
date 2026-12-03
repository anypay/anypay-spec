// Offline checks for live/: the plan covers the spec exactly, never sends a
// money-moving step, and the response checker follows the spec.
import test from "node:test";
import assert from "node:assert/strict";
import { listOperations, loadSpec, makeResponseChecker } from "../../live/lib.mjs";
import { plan, TAG } from "../../live/plan.mjs";

const spec = loadSpec();
const ops = listOperations(spec);
const ctx = { runId: "test", email: `${TAG}@example.com`, password: "pw", jwt: "j", token: "t", appToken: "a", invoice: "inv", paymentRequest: "pr" };

test("the live plan lists every spec operation exactly once", () => {
  const planned = plan.map((e) => e.id);
  assert.deepEqual([...planned].sort(), ops.map((o) => o.operationId).sort());
  assert.equal(new Set(planned).size, planned.length, "duplicate plan entries");
});

test("every plan entry has a known kind, and skips say why", () => {
  for (const e of plan) {
    assert.ok(["read", "write", "probe", "skip"].includes(e.kind), `${e.id}: kind ${e.kind}`);
    if (e.kind === "skip") assert.ok(e.reason, `${e.id}: skip without a reason`);
  }
});

test("no entry sends a payment-protocol step that verifies or broadcasts a transaction", () => {
  for (const e of plan) {
    const targets = e.each ? ["x"] : [undefined];
    for (const t of targets) {
      const req = e.request(ctx, t);
      const step = req.headers?.["x-content-type"];
      assert.ok(!step || step === "application/payment-request", `${e.id} sends ${step}`);
    }
  }
});

test("reads use GET and match the spec's method", () => {
  const byId = new Map(ops.map((o) => [o.operationId, o]));
  for (const e of plan) {
    const req = e.request(ctx, "x");
    assert.equal(req.method || "GET", byId.get(e.id).method, `${e.id}: method differs from the spec`);
    if (e.kind === "read") assert.ok(["GET", "POST"].includes(byId.get(e.id).method));
  }
});

test("invoices the plan creates are tagged and cancelled", () => {
  const creators = plan.filter((e) => /^createInvoice/.test(e.id) && e.id !== "createInvoiceNote");
  for (const e of creators) {
    const body = e.request(ctx).body;
    assert.match(body.external_id, new RegExp(TAG), `${e.id}: external_id tag`);
    assert.match(body.memo, /never paid/, `${e.id}: memo`);
  }
  const cancel = plan.find((e) => e.id === "cancelInvoice");
  assert.deepEqual(cancel.each({ invoice: "a", invoiceDeprecated: "b", invoiceV1: "c" }), ["a", "b", "c"]);
});

test("the response checker accepts a documented body and rejects an undocumented status", () => {
  const check = makeResponseChecker(spec);
  const createToken = ops.find((o) => o.operationId === "createAccessToken");
  assert.deepEqual(check(createToken, 200, "application/json", { uid: "u", account_id: 1, email: "a@example.com" }).problems, []);
  assert.ok(check(createToken, 200, "application/json", { uid: "u" }).problems.length > 0, "missing required fields");
  assert.equal(check(createToken, 418, "application/json", {}).documented, false);
});
