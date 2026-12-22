import { createHmac } from "node:crypto";
import { normalizePhone } from "../phone";
import { createSupabaseServiceRoleClient } from "../supabase/server";
import { shopifyGraphQL } from "./client";
import { getPrimaryShop } from "./shops";

// Shopify doesn't expose an orders filter for shippingAddress.phone.
// Index both phone fields, without storing the original numbers or entire orders.
const INDEX_QUERY = /* GraphQL */ `
  query OrderPhones($query: String, $after: String) {
    orders(first: 250, sortKey: UPDATED_AT, query: $query, after: $after) {
      nodes { id updatedAt phone shippingAddress { phone } }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

interface IndexPage {
  orders: {
    nodes: {
      id: string;
      updatedAt: string;
      phone: string | null;
      shippingAddress: { phone: string | null } | null;
    }[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

function indexContext() {
  const shop = getPrimaryShop();
  const secret = shop.clientSecret || shop.adminToken;
  if (!secret) throw new Error("Missing shop credentials");
  const digest = (value: string) => createHmac("sha256", secret)
    .update(`order-phone-index:v1:${shop.domain}:${value}`).digest("hex");
  // A credential rotation or newly granted historical access needs a fresh backfill.
  const scope = process.env.SHOPIFY_READ_ALL_ORDERS === "true" ? "all" : "recent";
  return { partition: `${shop.domain}:${digest(scope).slice(0, 16)}`, digest };
}

type Database = ReturnType<typeof createSupabaseServiceRoleClient>;
const table = "order_phone_index";
let syncing: Promise<boolean> | undefined;

async function sync(db: Database, { partition, digest }: ReturnType<typeof indexContext>) {
  const { data, error } = await db.from("order_phone_sync").select("since,after_cursor")
    .eq("shop", partition).maybeSingle();
  if (error) throw new Error("Phone index unavailable");

  const since = data?.since ? new Date(data.since).toISOString() : null;
  const query = since ? `updated_at:>='${since}'` : null;
  let after: string | null = data?.after_cursor ?? null;
  let first: string | null = null;
  let latest: string | null = null;
  for (let page = 0; page < 10; page++) {
    const { orders }: IndexPage = await shopifyGraphQL<IndexPage>(INDEX_QUERY, { query, after });
    const rows = orders.nodes.map(order => {
      const keys = [order.phone, order.shippingAddress?.phone]
        .map(value => normalizePhone(value || "")).filter((phone): phone is string => !!phone)
        .map(digest);
      return { shop: partition, order_id: order.id, phone_keys: [...new Set(keys)], updated_at: order.updatedAt };
    });
    if (rows.length) {
      const { error } = await db.from(table).upsert(rows, { onConflict: "shop,order_id" });
      if (error) throw new Error("Phone index update failed");
      first ??= rows[0].updated_at;
      latest = rows[rows.length - 1].updated_at;
    }
    if (!orders.pageInfo.hasNextPage) {
      after = null;
      break;
    }
    if (!orders.pageInfo.endCursor || orders.pageInfo.endCursor === after) throw new Error("Missing cursor");
    after = orders.pageInfo.endCursor;
  }
  // Narrow the next batch by update time to stay below Shopify's 25,000
  // pagination limit. Include timestamp ties and keep the cursor for a batch
  // of simultaneous updates. Overlap the last minute on incremental refreshes.
  if (latest || data?.after_cursor) {
    const resumeCursor = after && first === latest ? after : null;
    const checkpoint = await db.from("order_phone_sync").upsert({
      shop: partition, after_cursor: resumeCursor,
      since: resumeCursor || !latest ? since : new Date(Date.parse(latest) - (after ? 0 : 60_000)).toISOString(),
    });
    if (checkpoint.error) throw new Error("Phone sync checkpoint failed");
  }
  return !after;
}

export function syncOrderPhones() {
  syncing ??= sync(createSupabaseServiceRoleClient(), indexContext()).finally(() => { syncing = undefined; });
  return syncing;
}

export async function indexedOrderIds(phone: string): Promise<string[] | null> {
  if (!await syncOrderPhones()) return null;
  const db = createSupabaseServiceRoleClient();
  const context = indexContext();

  const ids: string[] = [];
  for (;;) {
    const { data, error } = await db.from(table).select("order_id").eq("shop", context.partition)
      .contains("phone_keys", [context.digest(phone)]).order("order_id")
      .range(ids.length, ids.length + 249);
    if (error || !data) throw new Error("Phone lookup failed");
    ids.push(...data.map(row => row.order_id));
    if (data.length < 250) return ids;
  }
}
