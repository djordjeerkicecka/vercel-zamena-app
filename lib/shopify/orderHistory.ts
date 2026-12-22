import { parseOrderNumber } from "../orderNumber";
import type { OrderPreviewDTO } from "../types";
import { shopifyGraphQL } from "./client";
import { indexedOrderIds } from "./orderPhoneIndex";
import { phoneMatchesOrder } from "./orders";

const PREVIEW_QUERY = /* GraphQL */ `
  query OrderPreviews($ids: [ID!]!, $after: String) {
    nodes(ids: $ids) {
      ... on Order {
        id
        name
        createdAt
        phone
        shippingAddress { phone }
        lineItems(first: 20, after: $after) {
          nodes {
            title
            variantTitle
            quantity
            image { url(transform: { maxWidth: 160, maxHeight: 160 }) }
            product { featuredMedia { preview { image { url(transform: { maxWidth: 160, maxHeight: 160 }) } } } }
          }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  }
`;

interface PreviewOrder {
  id: string;
  name: string;
  createdAt: string;
  phone: string | null;
  shippingAddress: { phone: string | null } | null;
  lineItems: {
    nodes: {
      title: string;
      variantTitle: string | null;
      quantity: number;
      image: { url: string } | null;
      product: { featuredMedia: { preview: { image: { url: string } | null } | null } | null } | null;
    }[];
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
  };
}

async function previews(ids: string[], after: string | null = null) {
  const { nodes } = await shopifyGraphQL<{ nodes: (PreviewOrder | null)[] }>(PREVIEW_QUERY, { ids, after });
  return nodes;
}

export async function findOrdersByPhone(normalizedPhone: string): Promise<OrderPreviewDTO[] | null> {
  const ids = await indexedOrderIds(normalizedPhone);
  if (!ids) return null; // Initial indexing is still in progress.
  const results = new Map<string, OrderPreviewDTO>();
  for (let i = 0; i < ids.length; i += 10) {
    const batch = await previews(ids.slice(i, i + 10));
    for (const order of batch) {
      // Index entries may outlive a deletion or phone change. Always recheck live data.
      if (!order || !phoneMatchesOrder(order, normalizedPhone)) continue;
      const orderNumber = parseOrderNumber(order.name);
      if (!orderNumber || results.has(orderNumber)) continue;

      const items: OrderPreviewDTO["items"] = [];
      let page = order.lineItems;
      for (;;) {
        for (const item of page.nodes) {
          items.push({
            title: item.title,
            variantTitle: item.variantTitle,
            quantity: item.quantity,
            imageUrl: item.image?.url ?? item.product?.featuredMedia?.preview?.image?.url ?? null,
          });
        }
        if (!page.pageInfo.hasNextPage) break;
        if (!page.pageInfo.endCursor) throw new Error("Missing line item cursor");
        const [next] = await previews([order.id], page.pageInfo.endCursor);
        if (!next || next.id !== order.id || !phoneMatchesOrder(next, normalizedPhone)) {
          throw new Error("Order changed during lookup");
        }
        page = next.lineItems;
      }
      results.set(orderNumber, { orderNumber, createdAt: order.createdAt, items });
    }
  }
  return [...results.values()].sort((a, b) =>
    Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
    b.orderNumber.localeCompare(a.orderNumber, "en", { numeric: true })
  );
}
