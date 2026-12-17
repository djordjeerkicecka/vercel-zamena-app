import type { SupabaseClient } from "@supabase/supabase-js";
import { createPickup, splitStreet } from "@/lib/slanjepaketa";

interface PickupOverrides {
  name?: string;
  street?: string;
  city?: string;
  zip?: string;
  phone?: string;
}

const SYSTEM = "zamene@automatika";

export async function recordPickupNote(
  db: SupabaseClient, ticketId: string, note: string, author = SYSTEM
) {
  try {
    const { error } = await db.from("ticket_notes").insert({
      ticket_id: ticketId, author_email: author, note,
    });
    if (error) console.error("Pickup note failed", ticketId, error.code);
  } catch {
    // An audit write must never change a booking outcome.
    console.error("Pickup note unavailable", ticketId);
  }
}

// Both paths use the saved return items. Only an authenticated admin may pass overrides.
export async function scheduleTicketPickup(
  db: SupabaseClient,
  ticketId: string,
  admin?: { email?: string; overrides: PickupOverrides }
) {
  const { data: ticket, error } = await db.from("tickets")
    .select("ticket_number, type, status, customer_name, shipping_address1, shipping_address2, shipping_city, shipping_zip, shipping_country, phone, ticket_items(sku, quantity)")
    .eq("id", ticketId)
    .single();
  if (error || !ticket) return { error: "Tiket nije pronađen.", status: 404 };
  if (!admin && (ticket.type !== "ZAMENA" || ticket.status !== "novo")) {
    return { error: "Zahtev više nije nov.", status: 409 };
  }

  const body = admin?.overrides ?? {};
  const street = (body.street ?? [ticket.shipping_address1, ticket.shipping_address2].filter(Boolean).join(", ")).trim();
  const city = (body.city ?? ticket.shipping_city ?? "").trim();
  const zip = (body.zip ?? ticket.shipping_zip ?? "").trim();
  const phone = (body.phone ?? ticket.phone ?? "").trim();
  const name = (body.name ?? ticket.customer_name ?? "").trim();
  if (!street || !city || !zip || !phone || !name) {
    return { error: "Nedostaju podaci za preuzimanje (ime, adresa, grad, poštanski broj, telefon).", status: 400 };
  }
  const items = ticket.ticket_items as { sku: string | null; quantity: number }[];
  if (!items.length || items.some(i => !i.sku?.trim() || !Number.isInteger(i.quantity) || i.quantity < 1)) {
    return { error: "Proverite SKU šifre i količine svih artikala za preuzimanje.", status: 400 };
  }

  const { data: previous, error: lookupError } = await db.from("ticket_shipments")
    .select("status")
    .eq("ticket_id", ticketId)
    .eq("kind", "PREUZIMANJE");
  if (lookupError || !previous) return { error: "Provera prethodnih naloga nije uspela.", status: 502 };
  const duplicate = { error: "Preuzimanje za ovaj tiket već postoji.", status: 409 };
  if (previous.some(row => !["CANCELED", "REJECTED"].includes(row.status))) return duplicate;

  // Claim the unique custom_number BEFORE calling SP. A concurrent admin click cannot
  // book another courier. Canceled/rejected orders retain their original webhook keys.
  const prefix = ticket.ticket_number.replace(/^ZR-/, "TZ-");
  const customNumber = previous.length ? `${prefix}-P-${previous.length + 1}` : `${prefix}-P`;
  const { data: claim, error: claimError } = await db.from("ticket_shipments").insert({
    ticket_id: ticketId,
    kind: "PREUZIMANJE",
    custom_number: customNumber,
    sp_order_id: "",
    status: "PROCESSING",
  }).select("id").single();
  if (claimError?.code === "23505") return duplicate;
  if (claimError || !claim) return { error: "Nalog za preuzimanje nije sačuvan.", status: 502 };

  const country = ticket.shipping_country?.trim() || "Srbija";
  let order;
  try {
    order = await createPickup({
      customNumber,
      products: items.map(i => ({ code: i.sku!.trim(), quantity: i.quantity })),
      customer: {
        name, city, postal_code: zip, phone, ...splitStreet(street),
        country: /^(serbia|rs)$/i.test(country) ? "Srbija" : country,
      },
    });
    if (!order?._id || !order.courier_details?.status) throw new Error("Nepotpun odgovor SlanjePaketa.");
  } catch (cause) {
    // No automatic retry: a timeout may mean that SP already received the request.
    const message = cause instanceof Error ? cause.message : "Greška pri zakazivanju.";
    const warning = `${message} Pre ručnog zakazivanja proverite nalog ${customNumber} kod SlanjePaketa.`;
    await db.from("ticket_shipments").delete()
      .eq("id", claim.id).eq("sp_order_id", "").eq("status", "PROCESSING").is("tracking_code", null);
    return { error: warning, status: 502 };
  }

  // A webhook may already have advanced a PROCESSING order while the POST was in flight.
  const { data: shipment, error: saveError } = await db.from("ticket_shipments").update({
    sp_order_id: order._id,
    sp_number: order.number ?? null,
    ...(order.courier_details.status !== "PROCESSING" && { status: order.courier_details.status }),
  }).eq("id", claim.id).select().single();
  const reference = `#${order.number ?? order._id} (${customNumber})`;
  if (saveError || !shipment) {
    // Keep the claim. The provider has created an order even if our update failed.
    console.error("SP pickup could not be linked", ticketId, order._id, saveError?.code);
    return { error: `SlanjePaketa je kreirao nalog ${reference}. Proverite vezu sa tiketom. Ne zakazujte ponovo.`, status: 502 };
  }
  if (["CANCELED", "REJECTED"].includes(shipment.status)) {
    return { error: `SlanjePaketa nije prihvatio preuzimanje ${reference}.`, status: 502 };
  }

  await recordPickupNote(db, ticketId,
    `${admin ? "Zakazano" : "Automatski zakazano"} preuzimanje kod SlanjePaketa (nalog #${order.number ?? order._id}).`,
    admin?.email
  );
  return { shipment, status: 201 };
}
