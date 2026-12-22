const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const ts = require("typescript");
const { NextRequest } = require("next/server");

function load(file, mocks) {
  const source = fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const exports = {};
  new Function("require", "exports", outputText)(name => mocks[name] ?? require(name), exports);
  return exports;
}

const sample = {
  code: "SPF1234567890", status: "DELIVERED", type: "X_EXPRESS", packages: 1, weight: 0.46,
  receiver: { name: "Primer Kupac", address: "Tajno", city: "Beograd", note: "Tajno" },
  notes: [
    { date: "2026-04-01", note: "PROCESSING" }, { date: null, note: "Primer Kupac, Tajno, 064 1234567" },
    { date: "2026-04-03", note: "Pošiljka je na putu.", _id: "Tajno" }, { date: "2026-04-02", note: "SENT" },
    { date: "2026-04-04", status: "DELIVERED", note: "Tajno" },
  ],
};
const publicEvents = ["Pošiljka je isporučena.", "Pošiljka je na putu.", "Pošiljka je poslata.",
  "Pošiljka je u pripremi.", "Ažuriran je status pošiljke."];

const unfulfilled = { name: "#3012", cancelledAt: null, displayFulfillmentStatus: "UNFULFILLED", fulfillments: [] };
const fulfilled = {
  ...unfulfilled, displayFulfillmentStatus: "FULFILLED",
  fulfillments: [
    { status: "CANCELLED", createdAt: "2026-12-15", trackingInfo: [{ number: "SPF999999" }] },
    { status: "SUCCESS", createdAt: "2026-12-14", displayStatus: "IN_TRANSIT",
      trackingInfo: [{ number: null }, { number: "OTHER12345" }, { number: " spf1234567890 " }] },
  ],
};

function setup(t, { ticket = null, response = sample, order = null } = {}) {
  const previous = process.env.SLANJEPAKETA_TOKEN;
  process.env.SLANJEPAKETA_TOKEN = "test";
  t.after(() => {
    if (previous == null) delete process.env.SLANJEPAKETA_TOKEN;
    else process.env.SLANJEPAKETA_TOKEN = previous;
  });
  const calls = [];
  const db = { maybeSingle: async () => ({ data: ticket }) };
  for (const key of ["from", "select", "eq", "in", "order", "limit"]) {
    db[key] = (...args) => { calls.push([key, ...args]); return db; };
  }
  const fetch = t.mock.method(global, "fetch", async (url, init) => {
    assert.ok(url.endsWith("/product-orders/status-info/" + sample.code));
    assert.equal(init.cache, "no-store");
    return Response.json(response, { status: response ? 200 : 404 });
  });
  const shopifyGraphQL = t.mock.fn(async () => ({ orders: { nodes: order ? [order] : [] } }));
  const service = load("lib/shipmentStatus.ts", {
    "@/lib/shipmentLabels": load("lib/shipmentLabels.ts", {}),
    "@/lib/orderNumber": load("lib/orderNumber.ts", {}),
    "@/lib/shopify/orderShipment": load("lib/shopify/orderShipment.ts", {
      "./client": { shopifyGraphQL },
    }),
    "@/lib/supabase/server": { createSupabaseServiceRoleClient: () => db },
    "@/lib/slanjepaketa": { getOrder: async id => {
      assert.equal(id, "send");
      return { package_type: "SEND_PACKAGE", courier_details: { codes: [sample.code] } };
    } },
  });
  const { GET } = load("app/status/[broj-porudzbine]/route.ts", {
    "@/lib/shipmentLabels": load("lib/shipmentLabels.ts", {}),
    "@/lib/shipmentStatus": service, "@/lib/rateLimiter": load("lib/rateLimiter.ts", {}),
  });
  const lookup = value => GET(new NextRequest("https://example.org/status/test"), {
    params: { "broj-porudzbine": value },
  });
  return { lookup, calls, fetch, shopifyGraphQL };
}

test("3012 and #3012 look up the same unfulfilled Shopify order without a tracking number", async t => {
  const { lookup, calls, fetch, shopifyGraphQL } = setup(t, { order: unfulfilled });
  for (const input of ["3012", " #3012 "]) {
    const response = await lookup(input);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      orderNumber: "3012", pending: true, status: "UNFULFILLED",
      statusLabel: "Porudžbina još nije poslata.", history: [],
    });
  }
  assert.deepEqual(calls.filter(([method]) => method === "in"), [
    ["in", "order_number", ["3012", "#3012"]], ["in", "order_number", ["3012", "#3012"]],
  ]);
  assert.equal(shopifyGraphQL.mock.callCount(), 2);
  for (const { arguments: [query, vars] } of shopifyGraphQL.mock.calls) {
    assert.deepEqual(vars, { query: "name:#3012" });
    assert.doesNotMatch(query, /email|phone|customer|address/i);
  }
  assert.equal(fetch.mock.callCount(), 0);
});

test("the active Shopify fulfillment resolves a private SPF code without returning personal details", async t => {
  const { lookup, fetch } = setup(t, { order: fulfilled });
  const response = await lookup("#3012");
  assert.equal(response.status, 200);
  const { history, ...summary } = await response.json();
  assert.deepEqual(history.map(item => item.note), publicEvents);
  assert.equal(history[0].date, "2026-04-04T00:00:00.000Z");
  assert.equal(history[4].date, null);
  assert.doesNotMatch(JSON.stringify(history), /Tajno|_id|SPF/);
  assert.deepEqual(summary, {
    orderNumber: "3012", status: "DELIVERED", courier: "X EXPRESS",
    statusLabel: "Pošiljka je isporučena.", packages: 1, weight: 0.46,
    contact: { name: "X Express", phone: "011 443 44 44", tel: "+381114434444" },
  });
  assert.equal(fetch.mock.callCount(), 1);
});

test("Shopify can supply the SPF reference in a SlanjePaketa URL", async t => {
  const info = { number: "OTHER123", url: "https://slanjepaketa.rs/tracking/" + sample.code + "?src=shop" };
  const shipment = { ...fulfilled.fulfillments[1], trackingInfo: [info] };
  const { lookup, fetch } = setup(t, { order: { ...fulfilled, fulfillments: [shipment] } });
  const result = await (await lookup("3012")).json();
  assert.equal(result.history.length, 5);
  assert.equal(result.status, "DELIVERED");
  info.url = "https://example.com/tracking/" + sample.code;
  const other = await (await lookup("3012")).json();
  assert.equal(other.status, "IN_TRANSIT");
  assert.deepEqual(other.history, []);
  assert.equal(fetch.mock.callCount(), 1);
});

test("a missing tracking record falls back to the Shopify shipment status", async t => {
  const { lookup } = setup(t, { order: fulfilled, response: null });
  assert.deepEqual(await (await lookup("3012")).json(), {
    orderNumber: "3012", status: "IN_TRANSIT", pending: false, history: [], statusLabel: "Pošiljka je na putu.",
  });
});

test("another carrier's number is not sent to SlanjePaketa", async t => {
  const shipment = { ...fulfilled.fulfillments[1], trackingInfo: [{ number: "OTHER12345" }] };
  const { lookup, fetch } = setup(t, { order: { ...fulfilled, fulfillments: [shipment] } });
  assert.equal((await (await lookup("3012")).json()).status, "IN_TRANSIT");
  assert.equal(fetch.mock.callCount(), 0);
});

test("never tracks canceled orders, partial matches, or digits submitted as courier codes", async t => {
  const { lookup, fetch } = setup(t, { order: { ...fulfilled, cancelledAt: "2026-12-15" } });
  assert.equal((await (await lookup("3012")).json()).status, "CANCELED");
  assert.equal((await lookup("301")).status, 404);
  assert.equal((await lookup("1234567890")).status, 404);
  assert.equal(fetch.mock.callCount(), 0);
});

test("SPF and other tracking codes are invalid public inputs", async t => {
  const { lookup, calls, fetch, shopifyGraphQL } = setup(t);
  for (const input of [sample.code, " spf1234567890 ", "#SPF12345", "##3012", "3012xyz", "12345678901234567"]) {
    assert.equal((await lookup(input)).status, 400);
  }
  assert.deepEqual(calls, []);
  assert.equal(fetch.mock.callCount(), 0);
  assert.equal(shopifyGraphQL.mock.callCount(), 0);
});

test("replacement omits recipient and tracking details and all events, newest first, pending last", async t => {
  const { lookup, shopifyGraphQL } = setup(t, { ticket: { ticket_shipments: [
    { kind: "ZAMENA", tracking_code: " spf1234567890 " },
  ] } });
  const response = await lookup("3012");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const result = await response.json();
  assert.deepEqual(result.history.map(row => row.note), publicEvents);
  assert.equal(result.history.at(-1).date, null);
  assert.doesNotMatch(JSON.stringify(result), /Tajno|Primer|Kupac|Beograd|SPF|receiver|city/);
  assert.equal(result.contact.tel, "+381114434444");
  assert.equal(shopifyGraphQL.mock.callCount(), 0);
});

test("Shopify order resolves only the outbound replacement even if webhook has not arrived", async t => {
  const { lookup, calls } = setup(t, { ticket: { ticket_shipments: [
    { kind: "PREUZIMANJE", tracking_code: "OTHER123" },
    { kind: "ZAMENA", sp_order_id: "send" },
  ] } });
  const result = await (await lookup("#3014")).json();
  assert.equal(result.status, "DELIVERED");
  assert.equal(result.code, undefined);
  assert.ok(calls.some(([, key, val]) => key === "type" && val === "ZAMENA"));
  assert.ok(calls.some(([, key, val]) => key === "order_number" && val[0] === "3014"));
});

test("ticket code and manually entered tracking code", async t => {
  const { lookup, calls } = setup(t, { ticket: { ticket_shipments: [], exchange_tracking_number: sample.code } });
  assert.equal((await lookup("TZ-00012-Z")).status, 200);
  assert.ok(calls.some(([, key, val]) => key === "ticket_number" && val === "TZ-00012"));
});

test("missing, invalid and rate limited requests", async t => {
  const { lookup, fetch } = setup(t);
  assert.equal((await lookup("../admin")).status, 400);
  assert.equal((await lookup("3014")).status, 404);
  assert.equal((await lookup("TZ-00012")).status, 404);
  for (let i = 0; i < 12; i++) await lookup("!");
  assert.equal((await lookup("3014")).status, 429);
  assert.equal(fetch.mock.callCount(), 0);
});

test("a pending exchange never falls back to the original delivery", async t => {
  const ticket = { status: "novo", ticket_shipments: [] };
  const { lookup, shopifyGraphQL } = setup(t, { ticket, order: fulfilled });
  assert.deepEqual(await (await lookup("3012")).json(), {
    pending: true, status: "PROCESSING", statusLabel: "Pošiljka je u pripremi.", history: [],
  });
  ticket.status = "odbijeno";
  assert.deepEqual(await (await lookup("3012")).json(), {
    pending: false, status: "REJECTED", statusLabel: "Slanje je odbijeno.", history: [],
  });
  assert.equal(shopifyGraphQL.mock.callCount(), 0);
});

test("pending shipments have no fabricated events and invalid upstream data stays private", async t => {
  const ticket = { ticket_shipments: [{ kind: "ZAMENA", status: "PROCESSING" }] };
  const { lookup } = setup(t, { ticket, response: { code: "OTHER" } });
  assert.deepEqual(await (await lookup("3014")).json(), {
    pending: true, status: "PROCESSING", statusLabel: "Pošiljka je u pripremi.", history: [],
  });
  ticket.ticket_shipments[0].tracking_code = sample.code;
  assert.equal((await lookup("3014")).status, 502);
});
