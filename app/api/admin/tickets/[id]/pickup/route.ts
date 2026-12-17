import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAdmin } from "@/lib/supabase/requireUser";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/server";
import { cancelOrders, getOrder } from "@/lib/slanjepaketa";
import { scheduleTicketPickup } from "@/lib/ticketPickup";
import { isDemoMode } from "@/lib/demo";

export const dynamic = "force-dynamic";

interface ShipmentRow {
  id: string;
  ticket_id: string;
  kind: "PREUZIMANJE" | "ZAMENA";
  sp_order_id: string;
  sp_number: number | null;
  custom_number: string;
  status: string;
  tracking_code: string | null;
  notes: string;
}

const ACTIVE = ["PROCESSING", "SENT"];

/** GET — returns this ticket's SP shipments, refreshing live statuses for active ones. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  if (isDemoMode()) return NextResponse.json({ shipments: [] });
  const user = await getAuthenticatedAdmin();
  if (!user) return NextResponse.json({ error: "Niste prijavljeni." }, { status: 401 });

  const supabase = createSupabaseServiceRoleClient();
  const { data } = await supabase
    .from("ticket_shipments")
    .select("*")
    .eq("ticket_id", params.id)
    .order("created_at", { ascending: true })
    .returns<ShipmentRow[]>();

  const rows = data ?? [];
  for (const row of rows) {
    if (!row.sp_order_id || !ACTIVE.includes(row.status)) continue;
    try {
      const order = await getOrder(row.sp_order_id);
      const status = order.courier_details.status;
      const tracking = order.courier_details.code ?? order.courier_details.codes?.[0] ?? null;
      if (status !== row.status || (tracking && tracking !== row.tracking_code)) {
        row.status = status;
        if (tracking) row.tracking_code = tracking;
        await supabase
          .from("ticket_shipments")
          .update({ status, tracking_code: row.tracking_code })
          .eq("id", row.id);
      }
    } catch {
      // SP hiccup — keep the stored status; webhook or next refresh will catch up.
    }
  }

  return NextResponse.json({ shipments: rows });
}

/** POST — schedules a courier pickup from the customer for this ticket's returned items. */
export async function POST(request: NextRequest, { params }: { params: { id: string } }) {
  if (isDemoMode()) return NextResponse.json({ ok: true });
  const user = await getAuthenticatedAdmin();
  if (!user) return NextResponse.json({ error: "Niste prijavljeni." }, { status: 401 });

  const overrides = await request.json().catch(() => ({}));
  const result = await scheduleTicketPickup(createSupabaseServiceRoleClient(), params.id, {
    email: user.email, overrides,
  });
  return NextResponse.json(
    result.error ? { error: result.error } : { shipment: result.shipment },
    { status: result.status }
  );
}

/** DELETE — cancels a pickup that is still PROCESSING. */
export async function DELETE(request: NextRequest, { params }: { params: { id: string } }) {
  if (isDemoMode()) return NextResponse.json({ ok: true });
  const user = await getAuthenticatedAdmin();
  if (!user) return NextResponse.json({ error: "Niste prijavljeni." }, { status: 401 });

  const shipmentId = request.nextUrl.searchParams.get("shipmentId");
  if (!shipmentId) return NextResponse.json({ error: "Nedostaje shipmentId." }, { status: 400 });

  const supabase = createSupabaseServiceRoleClient();
  const { data: row } = await supabase
    .from("ticket_shipments")
    .select("*")
    .eq("id", shipmentId)
    .eq("ticket_id", params.id)
    .single<ShipmentRow>();
  if (!row) return NextResponse.json({ error: "Nalog nije pronađen." }, { status: 404 });
  if (!row.sp_order_id || row.status !== "PROCESSING") {
    return NextResponse.json(
      { error: "Otkazivanje je moguće samo dok je nalog u obradi (PROCESSING)." },
      { status: 400 }
    );
  }

  try {
    await cancelOrders([row.sp_order_id]);
    await supabase.from("ticket_shipments").update({ status: "CANCELED" }).eq("id", row.id);
    await supabase.from("ticket_notes").insert({
      ticket_id: params.id,
      author_email: user.email,
      note: `Otkazan SlanjePaketa nalog #${row.sp_number ?? row.sp_order_id} (${row.kind.toLowerCase()}).`,
    });
    return NextResponse.json({ ok: true });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 502 });
  }
}
