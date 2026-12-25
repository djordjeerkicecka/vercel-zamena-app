import { isIP } from "node:net";
import { jbPopupShop, tenziaPopupShop } from "@/lib/shopify/shops";
import { hex, issue, readBody, take } from "@/lib/shopify/jb-popup";

export const runtime = "nodejs";

// Direct browser call: Vercel sees the visitor IP instead of a Shopify proxy IP.
// This route has no Shopify data access and never receives the raw email or phone.
export async function POST(request: Request) {
  const origin = request.headers.get("origin");
  const allowed = (list?: string) => !!origin && !!list?.split(",").some(s => s.trim() === origin);
  const tenzia = allowed(process.env.TENZIA_POPUP_ORIGINS);
  if (!origin || !origin.startsWith("https://") || tenzia === allowed(process.env.JB_POPUP_ORIGINS)) {
    return new Response(null, { status: 403 });
  }
  const headers = { "Access-Control-Allow-Origin": origin, "Cache-Control": "no-store", Vary: "Origin" };
  const empty = (status: number) => new Response(null, { status, headers });
  try {
    const shop = tenzia ? tenziaPopupShop() : jbPopupShop();
    if (!shop) return empty(503);
    const ip = request.headers.get("x-vercel-forwarded-for") || request.headers.get("x-forwarded-for");
    if (!ip || !isIP(ip)) return empty(403);
    const { emailDigest } = await readBody(request);
    if (typeof emailDigest !== "string" || !hex.test(emailDigest)) return empty(400);
    if (!await take(shop, "ip:" + ip, 5, 600) || !await take(shop, "email:" + emailDigest, 3)) {
      return empty(429);
    }
    return Response.json(issue(shop, emailDigest), { headers });
  } catch {
    console.error("JB popup: session unavailable");
    return empty(503);
  }
}
