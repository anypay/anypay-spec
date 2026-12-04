// The live plan: one entry per OpenAPI operation, in the order they run.
//
// kind:
//   read   - reads only.
//   write  - creates test data, which a later entry removes or which is tagged
//            `anypayx-e2e` and never paid.
//   probe  - sends a request built to be refused, so the route is exercised
//            without its side effect (for example registering an existing email).
//   skip   - not sent, with the reason. Used for anything that moves money,
//            sends email, or cannot be undone.
//
// needs: context values that must exist first (set by earlier entries).
// expect: accepted statuses (default: any 2xx).
// request(ctx) -> { path, query?, headers?, body?, auth? }
//   auth: "jwt" | "token" | "app" | "password" (Basic email:password)
// after(ctx, body): stores what later entries need.

export const TAG = "anypayx-e2e";

// A Bitcoin burn address: nobody holds its key, so nothing sent there can reach a person.
export const BURN_ADDRESS = "1BitcoinEaterAddressDontSendf59kuE";

const testInvoice = (ctx, extra = {}) => ({
  amount: 0.01,
  currency: "USD",
  memo: `${TAG} test invoice, never paid`,
  external_id: `${TAG}-${ctx.runId}`,
  ...extra,
});

export const plan = [
  // Prices and coins (public).
  { id: "listPrices", kind: "read", request: () => ({ path: "/api/v1/prices" }) },
  { id: "getPriceHistory", kind: "read", request: () => ({ path: "/api/v1/prices/BTC/history" }) },
  { id: "convertPrice", kind: "read", request: () => ({ path: "/convert/1-USD/to-BTC" }) },
  { id: "listBaseCurrencies", kind: "read", request: () => ({ path: "/base_currencies" }) },
  { id: "listCoins", kind: "read", request: () => ({ path: "/v1/api/system/coins" }) },

  // Account.
  {
    id: "registerAccount",
    kind: "probe",
    needs: ["email"],
    expect: [400],
    note: "Registers the existing test email, which the server must refuse; no account is created.",
    request: (ctx) => ({ method: "POST", path: "/v1/api/account/register", body: { email: ctx.email, password: ctx.password } }),
  },
  {
    id: "login",
    kind: "read",
    needs: ["email"],
    request: (ctx) => ({ method: "POST", path: "/v1/api/account/login", body: { email: ctx.email, password: ctx.password } }),
    after: (ctx, body) => {
      ctx.jwt = body?.accessToken;
    },
  },
  {
    id: "requestPasswordReset",
    kind: "skip",
    reason: "Sends a password-reset email. Set ANYPAY_LIVE_ALLOW_EMAIL=1 to send one to the test account.",
    enableWith: "allowEmail",
    needs: ["email"],
    request: (ctx) => ({ method: "POST", path: "/v1/api/account/password-reset", body: { email: ctx.email } }),
  },
  { id: "getMyAccount", kind: "read", needs: ["jwt"], request: () => ({ path: "/v1/api/account/my-account", auth: "jwt" }) },
  { id: "listAccountEvents", kind: "read", needs: ["jwt"], request: () => ({ path: "/v1/api/account/events", auth: "jwt" }) },
  { id: "listPayments", kind: "read", needs: ["jwt"], request: () => ({ path: "/v1/api/account/payments", query: { limit: 5 }, auth: "jwt" }) },
  { id: "listWebhooks", kind: "read", needs: ["jwt"], request: () => ({ path: "/v1/api/webhooks", query: { limit: 5 }, auth: "jwt" }) },
  {
    id: "createAccessToken",
    kind: "write",
    needs: ["email"],
    note: "Adds one access token to the test account per run (there is no route to delete one).",
    request: () => ({ method: "POST", path: "/access_tokens", auth: "password" }),
    after: (ctx, body) => {
      ctx.token = body?.uid;
    },
  },

  // Payout address (burn address, removed at the end).
  {
    id: "setAddress",
    kind: "write",
    needs: ["jwt"],
    request: () => ({
      method: "POST",
      path: "/v1/api/account/addresses",
      auth: "jwt",
      body: { chain: "BTC", currency: "BTC", value: BURN_ADDRESS, label: `${TAG} burn address` },
    }),
    after: (ctx) => {
      ctx.addressSet = true;
    },
  },
  { id: "listAddresses", kind: "read", needs: ["jwt"], request: () => ({ path: "/v1/api/account/addresses", auth: "jwt" }) },

  // Invoices (0.01 USD, tagged, never paid, cancelled at the end).
  {
    id: "createInvoice",
    kind: "write",
    needs: ["token"],
    request: (ctx) => ({ method: "POST", path: "/api/v1/invoices", auth: "token", body: testInvoice(ctx) }),
    after: (ctx, body) => {
      ctx.invoice = body?.invoice?.uid ?? body?.uid;
    },
  },
  {
    id: "createInvoiceDeprecated",
    kind: "write",
    needs: ["token"],
    request: (ctx) => ({ method: "POST", path: "/invoices", auth: "token", body: testInvoice(ctx) }),
    after: (ctx, body) => {
      ctx.invoiceDeprecated = body?.uid ?? body?.invoice?.uid;
    },
  },
  {
    id: "createInvoiceV1",
    kind: "write",
    needs: ["jwt"],
    request: (ctx) => ({ method: "POST", path: "/v1/api/invoices", auth: "jwt", body: testInvoice(ctx) }),
    after: (ctx, body) => {
      ctx.invoiceV1 = body?.invoice?.uid;
    },
  },
  { id: "listInvoices", kind: "read", needs: ["token"], request: () => ({ path: "/invoices", query: { limit: 5 }, auth: "token" }) },
  { id: "getInvoice", kind: "read", needs: ["invoice"], request: (ctx) => ({ path: `/api/v1/invoices/${ctx.invoice}` }) },
  {
    id: "getInvoiceV1",
    kind: "read",
    needs: ["invoice"],
    expect: [200, 404],
    note: "The spec says the handler reads the wrong path parameter; 404 is the documented outcome.",
    request: (ctx) => ({ path: `/v1/api/invoices/${ctx.invoice}` }),
  },
  { id: "getInvoicePaymentOptions", kind: "read", needs: ["invoice"], request: (ctx) => ({ path: `/invoices/${ctx.invoice}/payment_options` }) },
  {
    id: "listPaymentOptions",
    kind: "read",
    needs: ["invoice"],
    request: (ctx) => ({
      path: `/i/${ctx.invoice}`,
      headers: { accept: "application/payment-options", "x-paypro-version": "2" },
    }),
  },
  {
    id: "postPaymentProtocol",
    kind: "probe",
    needs: ["invoice"],
    note: "Only the first step (application/payment-request: pick BTC). The verification and payment steps, which check and broadcast a transaction, are never sent.",
    request: (ctx) => ({
      method: "POST",
      path: `/i/${ctx.invoice}`,
      headers: { "x-content-type": "application/payment-request", "x-paypro-version": "2" },
      body: { chain: "BTC", currency: "BTC" },
    }),
  },
  { id: "confirmInvoice", kind: "read", needs: ["invoice"], request: (ctx) => ({ path: `/api/v1/invoices/${ctx.invoice}/confirm` }) },
  {
    id: "createInvoiceNote",
    kind: "write",
    needs: ["invoice", "token"],
    request: (ctx) => ({ method: "POST", path: `/invoices/${ctx.invoice}/notes`, auth: "token", body: { note: `${TAG} note` } }),
  },
  { id: "getInvoicePayment", kind: "read", needs: ["invoice", "jwt"], expect: [200, 404], request: (ctx) => ({ path: `/v1/api/invoices/${ctx.invoice}/payment`, auth: "jwt" }) },
  { id: "listInvoiceEvents", kind: "read", needs: ["invoice", "jwt"], request: (ctx) => ({ path: `/v1/api/invoices/${ctx.invoice}/events`, auth: "jwt" }) },
  {
    id: "attemptWebhook",
    kind: "write",
    needs: ["invoice", "jwt"],
    note: "The test invoice has no webhook_url, so nothing leaves the server; the attempt is recorded.",
    request: (ctx) => ({ method: "POST", path: `/v1/api/webhooks/${ctx.invoice}/attempts`, auth: "jwt" }),
  },

  // Payment requests (need an app token).
  {
    id: "createPaymentRequest",
    kind: "write",
    needs: ["appToken"],
    request: (ctx) => ({
      method: "POST",
      path: "/r",
      auth: "app",
      body: {
        template: [{ currency: "BTC", to: [{ address: BURN_ADDRESS, amount: 0.01, currency: "USD" }] }],
        options: { metadata: { [TAG]: ctx.runId } },
      },
    }),
    after: (ctx, body) => {
      ctx.paymentRequest = body?.uid ?? body?.invoice_uid;
    },
  },
  { id: "getPaymentRequest", kind: "read", needs: ["paymentRequest"], request: (ctx) => ({ path: `/r/${ctx.paymentRequest}` }) },
  {
    id: "postPaymentProtocolR",
    kind: "probe",
    needs: ["paymentRequest"],
    note: "Only the payment-request step, never verification or payment.",
    request: (ctx) => ({
      method: "POST",
      path: `/r/${ctx.paymentRequest}`,
      headers: { "x-content-type": "application/payment-request", "x-paypro-version": "2" },
      body: { chain: "BTC", currency: "BTC" },
    }),
  },
  {
    id: "cancelPaymentRequest",
    kind: "write",
    cleanup: true,
    needs: ["paymentRequest", "appToken"],
    request: (ctx) => ({ method: "DELETE", path: `/r/${ctx.paymentRequest}`, auth: "app" }),
  },

  // Cleanup. These run even when earlier entries failed.
  {
    id: "cancelInvoice",
    kind: "write",
    cleanup: true,
    needs: ["token"],
    note: "Cancels every invoice this run created.",
    each: (ctx) => [ctx.invoice, ctx.invoiceDeprecated, ctx.invoiceV1].filter(Boolean),
    request: (ctx, uid) => ({ method: "DELETE", path: `/invoices/${uid}`, auth: "token" }),
  },
  {
    id: "removeAddress",
    kind: "write",
    cleanup: true,
    needs: ["jwt", "addressSet"],
    request: () => ({ method: "DELETE", path: "/v1/api/account/addresses/BTC", auth: "jwt" }),
  },
];
