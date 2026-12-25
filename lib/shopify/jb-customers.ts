import { shopifyGraphQLForShop } from "./client";
import { lifetime, take } from "./jb-popup";
import type { ShopConfig } from "./shops";

type Customer = {
  id: string;
  createdAt: string;
  defaultEmailAddress: { emailAddress: string } | null;
  defaultPhoneNumber: { phoneNumber: string } | null;
  tags: string[];
};
type Result = { userErrors: { field: string[] | null }[] };
type Submission = { email: string; phone: string; viber: boolean; marker: string; issuedAt: number };

const lookup = `query PopupCustomer($email: String!) {
  customerByIdentifier(identifier: {emailAddress: $email}) {
    id createdAt tags defaultEmailAddress { emailAddress } defaultPhoneNumber { phoneNumber }
  }
}`;
const update = `mutation PopupPhone($input: CustomerInput!) {
  customerUpdate(input: $input) { customer { id defaultPhoneNumber { phoneNumber } } userErrors { field message } }
}`;
const tags = `mutation PopupTags($id: ID!, $add: [String!]!, $remove: [String!]!) {
  tagsAdd(id: $id, tags: $add) { userErrors { field } }
  tagsRemove(id: $id, tags: $remove) { userErrors { field } }
}`;

export function eligible(customer: Customer, data: Submission, tenziaPopup = false) {
  const created = Date.parse(customer.createdAt);
  const now = Date.now();
  return !!customer.id && customer.defaultPhoneNumber === null &&
    customer.defaultEmailAddress?.emailAddress.toLowerCase() === data.email &&
    (!tenziaPopup || created >= data.issuedAt) &&
    created <= now && now - created <= lifetime * 1000 &&
    customer.tags.includes("popup-2027") && customer.tags.includes(data.marker) &&
    !customer.tags.includes("popup-telefon");
}

export async function savePopupPhone(shop: ShopConfig, data: Submission) {
  if (!shop.popupOnly) throw new Error("JB only");
  const find = async () => (await shopifyGraphQLForShop<{ customerByIdentifier: Customer | null }>(
    shop, lookup, { email: data.email }
  )).customerByIdentifier;

  // The newsletter form and Shopify customer index may finish a little apart.
  let customer = await find();
  for (const delay of [300, 700, 1400]) {
    if (customer && (customer.defaultPhoneNumber || customer.tags.includes(data.marker))) break;
    await new Promise(resolve => setTimeout(resolve, delay));
    customer = await find();
  }
  if (!customer || !eligible(customer, data, shop.tenziaPopup)) {
    console.info("JB popup: customer missing or ineligible");
    return false;
  }
  const id = customer.id;
  if (!await take(shop, "customer:" + id, 1, 30)) return false;
  // Re-read after acquiring the per-customer claim to avoid stale overwrites.
  customer = await find();
  if (!customer || customer.id !== id || !eligible(customer, data, shop.tenziaPopup)) return false;

  const { customerUpdate } = await shopifyGraphQLForShop<{
    customerUpdate: { customer: Pick<Customer, "id" | "defaultPhoneNumber"> | null; userErrors: { field: string[] | null; message: string }[] }
  }>(shop, update, { input: { id, phone: data.phone } });
  if (customerUpdate.userErrors.length) {
    if (!customerUpdate.userErrors.every(error => error.field?.includes("phone"))) {
      throw new Error("Customer update failed");
    }
    // Never log raw Shopify messages, which may contain customer data.
    const reason = customerUpdate.userErrors.map(({ message }) =>
      /taken|already|in use/i.test(message) ? "in_use" :
      /invalid|not valid|format/i.test(message) ? "invalid" : "other"
    );
    console.warn("JB popup: Shopify rejected phone", reason);
    return false;
  }
  const saved = customerUpdate.customer;
  if (saved?.id !== id || saved.defaultPhoneNumber?.phoneNumber !== data.phone) {
    console.warn("JB popup: phone write not confirmed");
    return false;
  }

  // Viber consent does not authorize an SMS subscription.
  try {
    const result = await shopifyGraphQLForShop<{ tagsAdd: Result; tagsRemove: Result }>(shop, tags, {
      id, add: ["popup-telefon", data.viber ? "viber-da" : "viber-ne"],
      remove: [data.marker, data.viber ? "viber-ne" : "viber-da"],
    });
    if (result.tagsAdd.userErrors.length || result.tagsRemove.userErrors.length) {
      throw new Error("Customer tagging failed");
    }
  } catch {
    console.error("JB popup: phone saved but tagging failed");
  }
  return true;
}
