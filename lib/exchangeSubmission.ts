import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { parseOrderNumber } from "@/lib/orderNumber";
import { findOrderByNumberAndPhone } from "@/lib/shopify/orders";
import { checkRateLimit, sweepExpiredBuckets } from "@/lib/rateLimiter";
import type { SubmitTicketPayload } from "@/lib/types";

// The contact phone is editable. Verify the original lookup again before the
// public endpoint is allowed to initiate a real courier pickup.
export async function verifyExchange(payload: SubmitTicketPayload, headers: Headers) {
  const ip = headers.get("x-forwarded-for")?.split(",")[0].trim() || headers.get("x-real-ip") || "unknown";
  sweepExpiredBuckets();
  if (!checkRateLimit(`exchange:${ip}`, 5, 10 * 60 * 1000).allowed) {
    return { error: "Previše pokušaja. Pokušajte ponovo za nekoliko minuta.", status: 429 };
  }
  const number = parseOrderNumber(payload.orderNumber);
  const phone = payload.orderPhone ?? payload.phone;
  const order = number && typeof phone === "string" && await findOrderByNumberAndPhone(number, phone);
  const invalid = { error: "Proverite broj porudžbine, telefon i izabrane artikle.", status: 400 };
  if (!order || order.orderId !== payload.orderId) return invalid;
  const lines = new Map(order.lineItems.map(line => [line.lineItemId, line]));
  for (const item of payload.items) {
    const line = lines.get(item.lineItemId);
    if (!line || line.sku !== item.sku || !Number.isInteger(item.quantity) ||
        item.quantity < 1 || item.quantity > line.quantity) return invalid;
    lines.delete(item.lineItemId);
  }
  return { order };
}

interface PreviousExchange {
  id: string;
  ticket_number: string;
  status: string;
  ticket_items: { shopify_line_item_id: string }[];
  ticket_images: { storage_path: string }[];
  ticket_shipments: { kind: string; status: string; sp_order_id: string }[];
}

export async function prepareExchange(db: SupabaseClient, payload: SubmitTicketPayload) {
  const { data, error } = await db.from("tickets")
    .select("id, ticket_number, status, ticket_items(shopify_line_item_id), ticket_images(storage_path), ticket_shipments(kind, status, sp_order_id)")
    .eq("shopify_order_id", payload.orderId)
    .eq("type", "ZAMENA")
    .order("created_at", { ascending: false })
    .returns<PreviousExchange[]>();
  if (error || !data) throw new Error("Exchange lookup failed");

  const itemIds = new Map<string, string>();
  for (const { lineItemId } of payload.items) {
    const history = data.filter(t => t.ticket_items.some(i => i.shopify_line_item_id === lineItemId));
    // A retry from the same upload must never reopen a completed or rejected exchange.
    const replay = history.find(t => t.ticket_images.some(i => i.storage_path === payload.imagePaths[0]));
    if (replay) {
      if (["arhivirano", "odbijeno"].includes(replay.status)) {
        return { error: `Zahtev ${replay.ticket_number} je već obrađen.` };
      }
      const pickupScheduled = replay.ticket_shipments.some(s => s.kind === "PREUZIMANJE" &&
        s.sp_order_id && !["CANCELED", "REJECTED"].includes(s.status));
      return { existing: { ticketNumber: replay.ticket_number, pickupScheduled } };
    }
    const open = history.find(t => !["arhivirano", "odbijeno"].includes(t.status));
    if (open) {
      return { error: `Za ovaj artikal već postoji zahtev ${open.ticket_number}. Ako želite izmenu, kontaktirajte podršku.` };
    }

    // Two simultaneous submissions may both see no open ticket. Use the existing
    // ticket_items UUID primary key to let only one insert win for each order line.
    // A later exchange is possible once support has closed the previous ticket.
    const key = JSON.stringify([payload.orderId, lineItemId, history[0]?.id ?? null]);
    const id = createHash("sha256").update(key).digest("hex").slice(0, 32);
    itemIds.set(lineItemId, id);
  }
  return { itemIds };
}
