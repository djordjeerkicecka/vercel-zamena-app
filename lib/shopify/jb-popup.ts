import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { createSupabaseServiceRoleClient } from "../supabase/server";
import { shopifyOAuth } from "./oauth";
import type { ShopConfig } from "./shops";

export const lifetime = 30 * 60;
export const hex = /^[a-f0-9]{64}$/;
export const digest = (s: string) => createHash("sha256").update(s).digest("hex");

function sign(shop: ShopConfig, purpose: string, value: string) {
  if (!shop.popupOnly || !shop.clientSecret) throw new Error("Missing JB configuration");
  return createHmac("sha256", shop.clientSecret)
    .update(["jb-v1", shop.domain, purpose, value].join(":")).digest("hex");
}

export async function take(shop: ShopConfig, key: string, limit = 1, seconds = lifetime) {
  const { data, error } = await createSupabaseServiceRoleClient().rpc("jb_popup_take", {
    p_bucket: sign(shop, "limit", key), p_limit: limit, p_seconds: seconds,
  });
  if (error) throw new Error("JB limit unavailable");
  return data === true;
}

// Only the random public marker goes in contact[tags]. The bearer token stays in the tab.
export function issue(shop: ShopConfig, emailDigest: string) {
  const marker = "jbp-" + randomBytes(16).toString("hex");
  const id = Math.floor(Date.now() / 1000) + "." + marker;
  return { marker, sessionToken: id + "." + sign(shop, "session", id + "." + emailDigest) };
}

export function verifySession(shop: ShopConfig, token: string, email: string) {
  const match = /^(\d{10})\.(jbp-[a-f0-9]{32})\.([a-f0-9]{64})$/.exec(token);
  if (!match) return null;
  const [, seconds, marker, mac] = match;
  const age = Date.now() / 1000 - Number(seconds);
  if (age < -5 || age >= lifetime) return null;
  const expected = sign(shop, "session", seconds + "." + marker + "." + digest(email));
  return timingSafeEqual(Buffer.from(mac), Buffer.from(expected))
    ? { marker, issuedAt: Number(seconds) * 1000 } : null;
}

export async function verifyProxy(shop: ShopConfig, query: URLSearchParams) {
  const paths = shop.tenziaPopup ? ["/apps/tenzia"] : ["/apps/jb", "/apps/jb-telefon"];
  if (query.get("shop") !== shop.domain || !paths.includes(query.get("path_prefix") || "") ||
      query.has("hmac") || !hex.test(query.get("signature") || "") ||
      !/^\d{10}$/.test(query.get("timestamp") || "") ||
      Array.from(query.keys()).some(key => query.getAll(key).length !== 1)) return false;
  try {
    return await shopifyOAuth(shop).utils.validateHmac(query, { signator: "appProxy" });
  } catch { return false; }
}

export function normalizePhone(raw: string, country: string) {
  const prefix = country === "RS" ? "381" : country === "ME" ? "382" : country === "BA" ? "387" : "";
  if (!prefix || raw.length > 40 || !/^\+?[\d ().-]+$/.test(raw.trim())) return null;
  const number = raw.replace(/[ ().-]/g, "");
  const digits = /^(?:\+|00|38[127])/.test(number)
    ? number.replace(/^(?:\+|00)/, "") : prefix + number.replace(/^0/, "");
  return /^(?:381[1-9]\d{7,8}|382[1-9]\d{7}|387[1-9]\d{7,8})$/.test(digits) ? "+" + digits : null;
}

export async function readBody(request: Request): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  if (!reader) return {};
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 2048) { await reader.cancel(); return {}; }
    chunks.push(value);
  }
  try {
    const json = JSON.parse(Buffer.concat(chunks).toString());
    return json && typeof json === "object" ? json : {};
  } catch { return {}; }
}
