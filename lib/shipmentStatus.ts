import { getOrder } from "@/lib/slanjepaketa";
import { findOrderShipment } from "@/lib/shopify/orderShipment";
import { parseOrderNumber } from "@/lib/orderNumber";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";

const publicBase = "https://softver.slanjepaketa.rs/api/v1";
const trackingPattern = /^[A-Z0-9][A-Z0-9-]{4,39}$/;
const ticketPattern = /^(TZ|ZR)-\d{5,12}(-Z)?$/;

export function parseReference(input: string) {
  const orderNumber = parseOrderNumber(input);
  if (orderNumber) return { kind: "order", value: orderNumber };
  const value = input.trim().toUpperCase();
  if (ticketPattern.test(value)) return { kind: "ticket", value: value.replace(/-Z$/, "") };
  return null;
}

function courierContact(type: string, country: string) {
  switch (type) {
    case "DEXPRESS": return { name: "Dexpress", phone: "011 331 33 33", tel: "+381113313333" };
    case "BEX_EXPRESS": return { name: "BEX", phone: "0800 3 555 000", tel: "08003555000" };
    case "X_EXPRESS": return /bos|bih|herceg/i.test(country)
      ? { name: "X Express", phone: "1380", tel: "1380" }
      : { name: "X Express", phone: "011 443 44 44", tel: "+381114434444" };
    default: return null;
  }
}

function text(value: unknown) {
  return typeof value === "string" ? value.trim() : "";
}

function measure(value: unknown) {
  const number = typeof value === "number" ? value : Number(text(value));
  return Number.isFinite(number) && number > 0 ? number : null;
}

function maskName(value: string) {
  const name = Array.from(value);
  if (!name.length) return null;
  const visible = Math.min(3, name.length - 1);
  return name.slice(0, visible).join("") + "*".repeat(Math.max(3, name.length - visible));
}

async function track(code: string) {
  const base = process.env.SLANJEPAKETA_BASE_URL?.replace(/\/+$/, "");
  // The older sample configuration points to the marketing site, which serves HTML.
  const endpoint = !base || /^https:\/\/(www\.)?slanjepaketa\.rs\/api\/v1$/.test(base) ? publicBase : base;
  const response = await fetch(`${endpoint}/product-orders/status-info/${encodeURIComponent(code)}`, {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
  });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error("Tracking unavailable");

  const data = await response.json();
  if (text(data?.code).toUpperCase() !== code || !Array.isArray(data.notes)) {
    throw new Error("Unexpected tracking response");
  }

  const history = data.notes.flatMap((entry: { note?: string; date?: string } | null) => {
    const note = text(entry?.note);
    if (!note) return [];
    const time = Date.parse(text(entry?.date));
    return [{ note, date: time >= Date.UTC(2000, 0, 1) ? new Date(time).toISOString() : null }];
  });
  history.sort((a: { date: string | null }, b: { date: string | null }) =>
    (b.date || "").localeCompare(a.date || "")
  );

  const type = text(data.type).toUpperCase();
  return {
    code, status: text(data.status), history,
    courier: type.replace(/_/g, " "),
    contact: courierContact(type, text(data.customer_country) || text(data.country)),
    packages: measure(data.packages), weight: measure(data.weight),
    receiver: maskName(text(data.receiver?.name)), city: text(data.receiver?.city),
  };
}

async function originalShipmentStatus(orderNumber: string) {
  const order = await findOrderShipment(orderNumber);
  if (!order) return null;

  // Keep the tracking code and recipient details private for regular store orders.
  if (order.code && trackingPattern.test(order.code)) {
    const shipment = await track(order.code);
    if (shipment) {
      const { status, courier, contact, packages, weight, history } = shipment;
      return { orderNumber, status, courier, contact, packages, weight, history };
    }
  }
  return { orderNumber, status: order.status, pending: order.pending };
}

export async function shipmentStatus(reference: NonNullable<ReturnType<typeof parseReference>>) {
  const { kind, value } = reference;
  const query = createSupabaseServiceRoleClient()
    .from("tickets")
    .select("status, exchange_tracking_number, ticket_shipments(kind, sp_order_id, tracking_code, status, created_at)")
    .eq("type", "ZAMENA");
  const matching = kind === "ticket"
    ? query.eq("ticket_number", value)
    : query.in("order_number", [value, "#" + value]);
  const { data, error } = await matching.order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (error) throw new Error("Ticket lookup failed");
  if (!data) return kind === "order" ? originalShipmentStatus(value) : null;

  const shipment = data.ticket_shipments
    .filter(row => row.kind === "ZAMENA")
    .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  let code = text(shipment?.tracking_code).toUpperCase();
  let status = shipment?.status;
  if (!code && shipment?.sp_order_id && process.env.SLANJEPAKETA_TOKEN) {
    const order = await getOrder(shipment.sp_order_id);
    if (order?.package_type !== "SEND_PACKAGE") throw new Error("Invalid exchange shipment");
    code = (text(order.courier_details.code) || text(order.courier_details.codes?.[0])).toUpperCase();
    status = order.courier_details.status;
  }
  if (!code) code = text(data.exchange_tracking_number).toUpperCase();
  // A pending exchange must not show the original parcel as already delivered.
  if (!code) {
    if (!shipment && data.status === "odbijeno") return { status: "REJECTED", pending: false };
    return { pending: true, status: status ?? "PROCESSING" };
  }
  if (!trackingPattern.test(code)) return null;
  return track(code);
}
