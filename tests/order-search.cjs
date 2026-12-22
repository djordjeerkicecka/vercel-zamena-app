const test = require("node:test");
const assert = require("node:assert/strict");
const { NextRequest, NextResponse } = require("next/server");
const { createClient } = require("@supabase/supabase-js");
const load = require("./helpers/load.cjs");
const phone = load("lib/phone.ts");
const bosnian = "+387 60 123 4567";
const done = { hasNextPage: false, endCursor: null };

function setup({ index, previews, search } = {}) {
  const calls = [];
  const rows = new Map();
  let checkpoint = null;
  const db = createClient("https://db.test", "test", {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { fetch: async (path, init) => {
      const url = new URL(path);
      if (url.pathname === "/rest/v1/order_phone_sync") {
        if (init.method === "POST") {
          checkpoint = JSON.parse(init.body);
          return new Response(null, { status: 201 });
        }
        return Response.json(checkpoint ? [checkpoint] : []);
      }
      assert.equal(url.pathname, "/rest/v1/order_phone_index");
      const params = url.searchParams;
      if (init.method === "POST") {
        for (const row of JSON.parse(init.body)) rows.set(row.order_id, row);
        return new Response(null, { status: 201 });
      }
      const entries = [...rows.values()].filter(row => params.get("shop") === "eq." + row.shop);
      const key = /^cs\.\{([0-9a-f]{64})\}$/.exec(params.get("phone_keys"))[1];
      return Response.json(entries.filter(row => row.phone_keys.includes(key)));
    } },
  });
  const client = { shopifyGraphQL: async (query, variables) => {
    calls.push({ query, variables });
    assert.doesNotMatch(query, /firstName|lastName|address1|email|\bcustomer\b|\bzip\b/i);
    return query.includes("query OrderPhones") ? { orders: index(variables) } : { nodes: previews(variables) };
  } };
  const orders = load("lib/shopify/orders.ts", {
    "./client": client, "../phone": phone, "./sizeUtils": load("lib/shopify/sizeUtils.ts"),
  });
  const phoneIndex = load("lib/shopify/orderPhoneIndex.ts", {
    "./client": client, "../phone": phone,
    "./shops": { getPrimaryShop: () => ({ domain: "shop.test", clientSecret: "private" }) },
    "../supabase/server": { createSupabaseServiceRoleClient: () => db },
  });
  const history = load("lib/shopify/orderHistory.ts", {
    "./orders": orders, "../orderNumber": load("lib/orderNumber.ts"),
    "./orderPhoneIndex": phoneIndex, "./client": client,
  });
  const route = load("app/api/orders/search/route.ts", {
    "next/server": { NextResponse }, "@/lib/demo": { isDemoMode: () => false },
    "@/lib/phone": phone, "@/lib/rateLimiter": load("lib/rateLimiter.ts"),
    "@/lib/shopify/orderHistory": search ? { findOrdersByPhone: search } : history,
  });
  const post = value => route.POST(new NextRequest("https://app.test/api/orders/search", {
    method: "POST", body: JSON.stringify({ phone: value }),
  }));
  return { calls, rows, post };
}

function order(id, day, number = bosnian) {
  const date = `2026-06-${day}T08:00:00Z`;
  return {
    id, name: "#" + id, phone: number, shippingAddress: null, createdAt: date, updatedAt: date,
    email: "private@shop.test", customer: { name: "Private Name" },
    lineItems: {
      nodes: [{ title: "Patike", variantTitle: "Crne / 42", quantity: 2, image: { url: "shoe.jpg" },
        sku: "PRIVATE_SKU", product: null }], pageInfo: done,
    },
  };
}

test("history checks both phone fields, separates countries, paginates and only returns public previews", async () => {
  const newest = order("3012", "28", null);
  newest.shippingAddress = { phone: "00387 60/123-4567", address1: "Private Address" };
  newest.lineItems.pageInfo = { hasNextPage: true, endCursor: "next-item" };
  const more = order("3012", "28");
  more.lineItems.nodes = [
    { title: "Ulošci", variantTitle: null, quantity: 1, image: null,
      product: { featuredMedia: { preview: { image: { url: "product.jpg" } } } } },
    { title: "Poklon", variantTitle: null, quantity: 1, image: null, product: null },
  ];
  const older = order("4120", "10");
  older.shippingAddress = { phone: bosnian };
  const serbian = order("3013", "29", "060/123-4567");
  const changed = order("3014", "19");
  const deleted = order("3015", "20");
  const { calls, rows, post } = setup({
    index: ({ after }) => after === null
      ? { nodes: [older, changed, deleted], pageInfo: { hasNextPage: true, endCursor: "next-order" } }
      : { nodes: [newest, serbian], pageInfo: done },
    previews: ({ ids, after }) => {
      if (after) {
        assert.deepEqual(ids, ["3012"]);
        assert.equal(after, "next-item");
        return [more];
      }
      assert.deepEqual(ids, ["4120", "3014", "3015", "3012"]);
      return [older, { ...changed, phone: "0601234567" }, null, newest];
    },
  });
  const response = await post("+387 (60) 123-4567");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("cache-control"), /private, no-store/);
  assert.equal(calls[1].variables.after, "next-order");
  assert.equal(rows.get("4120").phone_keys.length, 1);
  assert.doesNotMatch(JSON.stringify([...rows.values()]), /1234567|Private|private|Patike|shoe.jpg/);
  const { orders } = await response.json();
  assert.deepEqual(orders.map(o => o.orderNumber), ["3012", "4120"]);
  assert.deepEqual(Object.keys(orders[0]).sort(), ["createdAt", "items", "orderNumber"]);
  assert.deepEqual(orders[0].items, [
    { title: "Patike", variantTitle: "Crne / 42", quantity: 2, imageUrl: "shoe.jpg" },
    { title: "Ulošci", variantTitle: null, quantity: 1, imageUrl: "product.jpg" },
    { title: "Poklon", variantTitle: null, quantity: 1, imageUrl: null },
  ]);
  assert.doesNotMatch(JSON.stringify(orders), /Private|private|PRIVATE|shipping|phone|email|customer|1234567/);
});

test("a changed phone removes old matches and incremental sync starts from the saved timestamp", async () => {
  let current = order("5010", "19", "0641234567");
  const { post, calls } = setup({
    index: () => ({ nodes: [current], pageInfo: done }),
    previews: () => [current],
  });
  assert.equal((await (await post("+381641234567")).json()).orders.length, 1);
  current = order("5010", "20", "0651234567");
  assert.deepEqual(await (await post("064 123 4567")).json(), { orders: [] });
  assert.match(calls[2].variables.query, /updated_at:.*2026-06-19/);
  assert.equal((await (await post("0651234567")).json()).orders.length, 1);
});

test("all matching orders are loaded across Shopify batches", async () => {
  const nodes = Array.from({ length: 23 }, (_, i) => order(String(i + 1000), "10"));
  const { post, calls } = setup({
    index: () => ({ nodes, pageInfo: done }),
    previews: ({ ids }) => nodes.filter(n => ids.includes(n.id)),
  });
  const data = await (await post(bosnian)).json();
  assert.equal(data.orders.length, nodes.length);
  assert.equal(data.orders[0].orderNumber, "1022");
  assert.deepEqual(calls.slice(1).map(c => c.variables.ids.length), [10, 10, 3]);
});

test("invalid inputs never reach Shopify, searches are limited, and upstream errors stay private", async () => {
  let calls = 0;
  const { post } = setup({ search: async () => { calls++; throw new Error("Private failure"); } });
  for (const input of [null, "123", "a0641234567", "0038760"]) assert.equal((await post(input)).status, 400);
  assert.equal(calls, 0);
  const response = await post(bosnian);
  assert.equal(response.status, 502);
  assert.doesNotMatch(await response.text(), /Private/);
  assert.equal((await post(bosnian)).status, 429);
  assert.equal(calls, 1);
});

test("a large initial import resumes at its cursor and never returns a partial order list", async () => {
  let page = 0;
  const { post } = setup({
    index: ({ after }) => {
      assert.equal(after, page ? "cursor-" + page : null);
      page++;
      return {
        nodes: [order(String(1000 + page), "10")],
        pageInfo: page === 11 ? done : { hasNextPage: true, endCursor: "cursor-" + page },
      };
    },
    previews: ({ ids }) => ids.map(id => order(id, "10")),
  });
  const pending = await post(bosnian);
  assert.equal(pending.status, 202);
  assert.deepEqual(await pending.json(), { pending: true });
  const complete = await post(bosnian);
  assert.equal(complete.status, 200);
  assert.equal((await complete.json()).orders.length, 11);
});

test("only a connection administrator can prepare the phone index", async () => {
  let allowed = false;
  let calls = 0;
  const actions = load("app/admin/shopify/actions.ts", {
    "@/lib/shopify/oauth-admin": { connectionAdministrator: async () => allowed },
    "@/lib/shopify/orderPhoneIndex": { syncOrderPhones: async () => { calls++; return true; } },
  });
  await assert.rejects(actions.preparePhoneSearch(), /Nedozvoljen/);
  assert.equal(calls, 0);
  allowed = true;
  assert.equal(await actions.preparePhoneSearch(), true);
  assert.equal(calls, 1);
});

test("historical batches narrow the Shopify time range and include orders at the timestamp boundary", async () => {
  let page = 0;
  const { post } = setup({
    index: ({ after, query }) => {
      page++;
      if (page === 11) {
        assert.equal(after, null);
        assert.match(query, /updated_at:>='2026-06-20T08:00:00.000Z'/);
        return { nodes: [order("1010", "20"), order("1011", "20")], pageInfo: done };
      }
      return { nodes: [order(String(1000 + page), String(page + 10))],
        pageInfo: { hasNextPage: true, endCursor: "c" + page } };
    },
    previews: ({ ids }) => ids.map(id => order(id, "20")),
  });
  assert.equal((await post(bosnian)).status, 202);
  const complete = await post(bosnian);
  assert.equal(complete.status, 200);
  assert.equal((await complete.json()).orders.length, 11);
});
