import { NextRequest, NextResponse } from "next/server";
import { checkRateLimit, sweepExpiredBuckets } from "@/lib/rateLimiter";
import { parseReference, shipmentStatus } from "@/lib/shipmentStatus";

export const dynamic = "force-dynamic";

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" },
  });
}

export async function GET(request: NextRequest, { params }: { params: { "broj-porudzbine": string } }) {
  sweepExpiredBuckets();
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || request.ip || "unknown";
  if (!checkRateLimit(`shipment-status:${ip}`, 15, 60000).allowed) {
    return reply({ error: "rate_limit" }, 429);
  }

  const reference = parseReference(params["broj-porudzbine"]);
  if (!reference) return reply({ error: "invalid" }, 400);
  try {
    const shipment = await shipmentStatus(reference);
    return shipment ? reply(shipment) : reply({ error: "not_found" }, 404);
  } catch {
    return reply({ error: "unavailable" }, 502);
  }
}
