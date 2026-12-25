import { jbPopupShop, tenziaPopupShop } from "@/lib/shopify/shops";
import { normalizePhone, readBody, take, verifyProxy, verifySession } from "@/lib/shopify/jb-popup";
import { savePopupPhone } from "@/lib/shopify/jb-customers";

export const runtime = "nodejs";

function reply(status: number) {
  return new Response(null, { status, headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request) {
  try {
    const shop = new URL(request.url).searchParams.get("path_prefix") === "/apps/tenzia" ? tenziaPopupShop() : jbPopupShop();
    if (!shop || !await verifyProxy(shop, new URL(request.url).searchParams)) return reply(403);
    const body = await readBody(request);
    if (typeof body.email !== "string" || typeof body.phone !== "string" ||
        typeof body.country !== "string" || typeof body.viber !== "boolean" ||
        typeof body.sessionToken !== "string") return reply(400);
    const email = body.email.trim().toLowerCase();
    const phone = normalizePhone(body.phone, body.country);
    if (!phone || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return reply(400);
    const session = verifySession(shop, body.sessionToken, email);
    if (!session) return reply(403);
    // Bound retries without treating an earlier failed attempt as success.
    if (!await take(shop, "token:" + session.marker, 5)) return reply(409);
    const saved = await savePopupPhone(shop, { ...session, email, phone, viber: body.viber });
    return reply(saved ? 204 : 409);
  } catch {
    console.error("JB popup: customer operation unavailable");
    return reply(503);
  }
}
