"use server";

import { connectionAdministrator } from "@/lib/shopify/oauth-admin";
import { syncOrderPhones } from "@/lib/shopify/orderPhoneIndex";

export async function preparePhoneSearch() {
  if (!await connectionAdministrator()) throw new Error("Nedozvoljen pristup.");
  return syncOrderPhones();
}
