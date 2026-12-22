import { NextRequest, NextResponse } from "next/server";
import { parseOrderNumber } from "@/lib/orderNumber";
import { findOrderByNumberAndPhone } from "@/lib/shopify/orders";
import { checkRateLimit, sweepExpiredBuckets } from "@/lib/rateLimiter";
import { isDemoMode, getMockOrder } from "@/lib/demo";

const MAX_ATTEMPTS = 5;
const WINDOW_MS = 10 * 60 * 1000; // 10 minutes

const GENERIC_NOT_FOUND_MESSAGE = "Porudžbina nije pronađena, proverite podatke.";

function getClientIp(request: NextRequest): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) return forwardedFor.split(",")[0].trim();
  return request.headers.get("x-real-ip") || "unknown";
}

function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: NextRequest) {
  sweepExpiredBuckets();

  const ip = getClientIp(request);
  const { allowed } = checkRateLimit(`order-lookup:${ip}`, MAX_ATTEMPTS, WINDOW_MS);

  if (!allowed) {
    return reply({ error: "Previše pokušaja. Pokušajte ponovo za nekoliko minuta." }, 429);
  }

  let body: { orderNumber?: string; phone?: string };
  try {
    body = await request.json();
  } catch {
    return reply({ error: "Neispravan zahtev." }, 400);
  }

  const orderNumber = typeof body?.orderNumber === "string" && parseOrderNumber(body.orderNumber);
  const phone = typeof body?.phone === "string" && body.phone.trim();

  if (!orderNumber || !phone) {
    return reply({ error: "Unesite broj porudžbine (npr. 3012 ili #3012) i broj telefona." }, 400);
  }

  try {
    const order = isDemoMode() ? getMockOrder(orderNumber) : await findOrderByNumberAndPhone(orderNumber, phone);

    if (!order) {
      return reply({ error: GENERIC_NOT_FOUND_MESSAGE }, 404);
    }

    if (order.lineItems.length === 0) {
      return reply({ error: "Porudžbina ne sadrži artikle koji se mogu vratiti." }, 404);
    }

    return reply({ order: { orderId: order.orderId, orderNumber, lineItems: order.lineItems } });
  } catch {
    return reply({ error: "Došlo je do greške prilikom pretrage porudžbine. Pokušajte ponovo." }, 500);
  }
}
