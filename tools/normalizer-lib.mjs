// Reference implementation of the legacy webhook normalizer.
// Spec: docs/legacy-webhook-normalizer.md. Vectors: vectors/normalizer/.
//
// normalize(input, registry) takes one parsed legacy message and returns one of:
//   { kind: "event", type, source, subject, dataschema, data }
//   { kind: "canonical", event }                 input was already a CloudEvent
//   { kind: "raw", reason, topic?, raw }         passed through untouched
//   { kind: "error", code, message }             known shape, but it cannot be normalized
//
// This file has no I/O and no dependencies, so it can be ported line by line. Schema validation is
// passed in as options.validate(dataschema, data), which returns null or an error string; tools/normalize-legacy.mjs
// and the tests supply one built on ajv.

const DECIMAL_RE = /^-?(0|[1-9][0-9]*)(\.[0-9]+)?$/;

// Which parts of the canonical data each event type carries (spec section "Field mapping").
// Keyed by legacy topic, because the type name comes from the registry.
export const SECTIONS = {
  "invoice.created": { quote: true, payment: false, confirmation: false },
  "invoice.paid": { quote: false, payment: true, confirmation: false },
  "invoice.cancelled": { quote: false, payment: false, confirmation: false },
  "payment.confirming": { quote: false, payment: true, confirmation: false },
  "payment.confirmed": { quote: false, payment: true, confirmation: true },
  "payment.failed": { quote: false, payment: true, confirmation: false },
  // revertPayment (lib/confirmations.ts) publishes the full payments and invoices rows. The invoice row is read
  // before the revert, so its status is stale; the event itself means the invoice is unpaid again.
  "payment.reverted": { quote: false, payment: true, confirmation: false, invoiceStatus: "unpaid" },
};

// Flat invoice row status -> legacy topic, and the payment.status the row implies.
// Statuses not listed pass through raw (reason "unmapped-status").
const FLAT_STATUS = {
  paid: { topic: "invoice.paid", paymentStatus: "paid" },
  confirming: { topic: "payment.confirming", paymentStatus: "confirming" },
  cancelled: { topic: "invoice.cancelled", paymentStatus: null },
};

class NormalizeError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const has = (o, k) => isObject(o) && Object.prototype.hasOwnProperty.call(o, k) && o[k] !== null && o[k] !== undefined;

/**
 * Converts a legacy money value to a canonical decimal string.
 * Strings must already be decimals. Numbers use the shortest round-trip form, written without an exponent.
 */
export function toDecimal(value, field) {
  if (typeof value === "string") {
    if (!DECIMAL_RE.test(value)) throw new NormalizeError("bad-decimal", `${field}: "${value}" is not a decimal string`);
    return value;
  }
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new NormalizeError("bad-decimal", `${field}: expected a number or decimal string`);
  }
  if (Object.is(value, -0)) return "0";
  const s = String(value);
  const m = /^(-?)(\d+)(?:\.(\d+))?e([+-]\d+)$/.exec(s);
  if (!m) return s;
  const [, sign, int, frac = "", expText] = m;
  const exp = Number(expText);
  const digits = int + frac;
  const point = int.length + exp; // position of the decimal point in `digits`
  let out;
  if (point <= 0) out = `0.${"0".repeat(-point)}${digits}`;
  else if (point >= digits.length) out = digits + "0".repeat(point - digits.length);
  else out = `${digits.slice(0, point)}.${digits.slice(point)}`;
  out = out.replace(/^0+(?=\d)/, "");
  if (out.includes(".")) out = out.replace(/0+$/, "").replace(/\.$/, "");
  return sign + out;
}

// Picks one value from two legacy names for the same field. Both present and different is an error.
function pick(obj, canonical, legacy, field) {
  const a = has(obj, canonical) ? obj[canonical] : undefined;
  const b = has(obj, legacy) ? obj[legacy] : undefined;
  if (a !== undefined && b !== undefined && a !== b) {
    throw new NormalizeError("conflicting-fields", `${field}: ${canonical} and ${legacy} are both set and differ`);
  }
  return a !== undefined ? a : b;
}

// account_id and app_id sit at the top of typed payloads. Raw invoice rows (payment.reverted) carry them on the invoice.
function copyIds(src, data) {
  for (const key of ["account_id", "app_id"]) {
    if (has(src, key)) data[key] = src[key];
    else if (isObject(src.invoice) && has(src.invoice, key)) data[key] = src.invoice[key];
  }
}

function buildData(topic, payload) {
  const sections = SECTIONS[topic];
  const inv = isObject(payload.invoice) ? payload.invoice : {};
  const invoice = {};
  if (has(inv, "uid")) invoice.uid = inv.uid;
  if (sections.invoiceStatus) invoice.status = sections.invoiceStatus;
  else if (has(inv, "status")) invoice.status = inv.status;
  // An empty external_id means "not set" on the server, so it is left out.
  if (has(inv, "external_id") && inv.external_id !== "") invoice.external_id = inv.external_id;
  if (sections.quote && isObject(inv.quote)) {
    const quote = {};
    const amount = pick(inv.quote, "amount", "value", "invoice.quote.amount");
    if (amount !== undefined) quote.amount = toDecimal(amount, "invoice.quote.amount");
    if (has(inv.quote, "currency")) quote.currency = inv.quote.currency;
    invoice.quote = quote;
  }
  const data = { invoice };
  if (sections.payment && isObject(payload.payment)) {
    const p = payload.payment;
    const payment = {};
    for (const key of ["chain", "currency"]) if (has(p, key)) payment[key] = p[key];
    const txid = pick(p, "txid", "hash", "payment.txid");
    if (txid !== undefined) payment.txid = txid;
    if (has(p, "status")) payment.status = p.status;
    data.payment = payment;
  }
  if (sections.confirmation && isObject(payload.confirmation)) {
    const c = payload.confirmation;
    const confirmation = {};
    if (has(c, "hash")) confirmation.hash = c.hash;
    if (has(c, "height")) confirmation.height = c.height;
    data.confirmation = confirmation;
  }
  copyIds(payload, data);
  return data;
}

function flatToPayload(row, paymentStatus) {
  const payload = { invoice: { uid: row.uid, status: row.status } };
  if (has(row, "external_id") && row.external_id !== "") payload.invoice.external_id = row.external_id;
  if (paymentStatus) {
    const payment = { status: paymentStatus };
    const chain = has(row, "chain") ? row.chain : row.currency;
    if (chain !== undefined && chain !== null) payment.chain = chain;
    if (has(row, "currency")) payment.currency = row.currency;
    const txid = pick(row, "txid", "hash", "payment.txid");
    if (txid !== undefined) payment.txid = txid;
    payload.payment = payment;
  }
  copyIds(row, payload);
  return payload;
}

function eventFor(topic, payload, registry, validate) {
  const ev = registry.events.find((e) => e.legacy_topic === topic);
  const data = buildData(topic, payload);
  const dataschema = `${registry.schema_base_url}${ev.schema}`;
  const problem = validate ? validate(dataschema, data) : null;
  if (problem) throw new NormalizeError("schema-invalid", `${ev.type}: ${problem}`);
  return { kind: "event", type: ev.type, source: ev.source, subject: data.invoice.uid, dataschema, data };
}

function knownTopic(topic, registry) {
  return Object.prototype.hasOwnProperty.call(SECTIONS, topic) && registry.events.some((e) => e.legacy_topic === topic);
}

/**
 * Normalizes one parsed legacy message. `registry` is the parsed events/registry.yaml.
 * options.validate(dataschema, data) -> null | string checks the result against the registered schema.
 */
export function normalize(input, registry, options = {}) {
  const { validate } = options;
  try {
    if (!isObject(input)) throw new NormalizeError("unrecognized-shape", "input is not a JSON object");

    // 1. Already canonical.
    if (has(input, "specversion")) return { kind: "canonical", event: input };

    // 2. Typed {topic, payload}.
    if (typeof input.topic === "string" && has(input, "payload")) {
      let { topic, payload } = input;
      // The double publish in amqp.ts nests the envelope once: {topic, payload: {topic, payload}}.
      if (isObject(payload) && payload.topic === topic && has(payload, "payload")) payload = payload.payload;
      if (!knownTopic(topic, registry)) return { kind: "raw", reason: "unknown-topic", topic, raw: input };
      // Raw database rows published under a core topic carry no `invoice` object.
      if (!isObject(payload) || !isObject(payload.invoice)) {
        return { kind: "raw", reason: "untyped-payload", topic, raw: input };
      }
      return eventFor(topic, payload, registry, validate);
    }

    // 3. Legacy flat invoice row.
    if (typeof input.uid === "string" && typeof input.status === "string" && !has(input, "topic")) {
      const map = FLAT_STATUS[input.status];
      if (!map || !knownTopic(map.topic, registry)) return { kind: "raw", reason: "unmapped-status", raw: input };
      return eventFor(map.topic, flatToPayload(input, map.paymentStatus), registry, validate);
    }

    throw new NormalizeError("unrecognized-shape", "not a CloudEvent, a {topic, payload} message or a flat invoice row");
  } catch (e) {
    if (e instanceof NormalizeError) return { kind: "error", code: e.code, message: e.message };
    throw e;
  }
}
