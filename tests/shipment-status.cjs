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
    { date: "2026-04-01", note: "Prvi" }, { date: null, note: "Kasnije" },
    { date: "2026-04-03", note: "Treći", _id: "Tajno" }, { date: "2026-04-02", note: "Drugi" },
    { date: "2026-04-04", note: "Četvrti" },
  ],
};

function setup(t, ticket = null, response = sample) {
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
  const service = load("lib/shipmentStatus.ts", {
    "@/lib/supabase/server": { createSupabaseServiceRoleClient: () => db },
    "@/lib/slanjepaketa": { getOrder: async id => {
      assert.equal(id, "send");
      return { package_type: "SEND_PACKAGE", courier_details: { codes: [sample.code] } };
    } },
  });
  const { GET } = load("app/status/[broj-porudzbine]/route.ts", {
    "@/lib/shipmentStatus": service, "@/lib/rateLimiter": load("lib/rateLimiter.ts", {}),
  });
  const lookup = value => GET(new NextRequest("https://example.org/status/test"), {
    params: { "broj-porudzbine": value },
  });
  return { lookup, calls, fetch };
}

test("public code returns only masked details and all events, newest first, pending last", async t => {
  const { lookup, calls } = setup(t);
  const response = await lookup(" spf1234567890 ");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /no-store/);
  const result = await response.json();
  assert.deepEqual(result.history.map(row => row.note), ["Četvrti", "Treći", "Drugi", "Prvi", "Kasnije"]);
  assert.equal(result.history.at(-1).date, null);
  assert.doesNotMatch(JSON.stringify(result), /Tajno|Primer|Kupac/);
  assert.equal(result.contact.tel, "+381114434444");
  assert.deepEqual(calls, []);
});

test("Shopify order resolves only the outbound replacement even if webhook has not arrived", async t => {
  const { lookup, calls } = setup(t, { ticket_shipments: [
    { kind: "PREUZIMANJE", tracking_code: "OTHER123" },
    { kind: "ZAMENA", sp_order_id: "send" },
  ] });
  assert.equal((await (await lookup("#3014")).json()).code, sample.code);
  assert.ok(calls.some(([, key, val]) => key === "type" && val === "ZAMENA"));
  assert.ok(calls.some(([, key, val]) => key === "order_number" && val[0] === "3014"));
});

test("ticket code and manually entered tracking code", async t => {
  const { lookup, calls } = setup(t, { ticket_shipments: [], exchange_tracking_number: sample.code });
  assert.equal((await lookup("TZ-00012-Z")).status, 200);
  assert.ok(calls.some(([, key, val]) => key === "ticket_number" && val === "TZ-00012"));
});

test("missing, invalid and rate limited requests", async t => {
  const { lookup, fetch } = setup(t, null, null);
  assert.equal((await lookup("../admin")).status, 400);
  assert.equal((await lookup("3014")).status, 404);
  assert.equal((await lookup(sample.code)).status, 404);
  for (let i = 0; i < 12; i++) await lookup("!");
  assert.equal((await lookup("3014")).status, 429);
  assert.equal(fetch.mock.callCount(), 1);
});

test("pending shipments have no fabricated events and invalid upstream data stays private", async t => {
  const { lookup } = setup(t, { ticket_shipments: [{ kind: "ZAMENA", status: "PROCESSING" }] }, { code: "OTHER" });
  assert.deepEqual(await (await lookup("3014")).json(), { pending: true, status: "PROCESSING" });
  assert.equal((await lookup(sample.code)).status, 502);
});
