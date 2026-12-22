import { NextRequest, NextResponse } from "next/server";
import { getMockOrderHistory, isDemoMode } from "@/lib/demo";
import { normalizePhone } from "@/lib/phone";
import { checkRateLimit, sweepExpiredBuckets } from "@/lib/rateLimiter";
import { findOrdersByPhone } from "@/lib/shopify/orderHistory";

export const maxDuration = 60;

function reply(data: unknown, status = 200) {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store", "X-Robots-Tag": "noindex, nofollow" },
  });
}

export async function POST(request: NextRequest) {
  sweepExpiredBuckets();
  const ip = request.headers.get("x-forwarded-for")?.split(",")[0].trim() || request.ip || "unknown";
  if (!checkRateLimit(`phone-search:${ip}`, 5, 10 * 60_000).allowed) {
    return reply({ error: "Previše pokušaja. Pokušajte ponovo za nekoliko minuta." }, 429);
  }

  const body = await request.json().catch(() => null);
  const raw = typeof body?.phone === "string" ? body.phone.trim() : "";
  const phone = /^\+?[\d\s()/.-]{8,32}$/.test(raw) && normalizePhone(raw);
  if (!phone) return reply({ error: "Unesite ispravan broj telefona." }, 400);

  try {
    const orders = isDemoMode() ? getMockOrderHistory() : await findOrdersByPhone(phone);
    if (!orders) return reply({ pending: true }, 202);
    return reply({ orders });
  } catch {
    return reply({ error: "Pretraga trenutno nije dostupna. Pokušajte ponovo kasnije." }, 502);
  }
}
