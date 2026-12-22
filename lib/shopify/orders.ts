import { shopifyGraphQL } from "./client";
import { normalizePhone } from "../phone";
import { SIZE_OPTION_PATTERN, parseSizeValue } from "./sizeUtils";
import type { OrderLineItemDTO, OrderLookupResultDTO } from "../types";

const ORDER_LOOKUP_QUERY = /* GraphQL */ `
  query FindOrder($query: String!, $after: String) {
    orders(first: 1, query: $query) {
      edges {
        node {
          id
          name
          phone
          shippingAddress {
            phone
            country
          }
          lineItems(first: 50, after: $after) {
            pageInfo { hasNextPage endCursor }
            edges {
              node {
                id
                title
                quantity
                image { url(transform: { maxWidth: 160, maxHeight: 160 }) }
                sku
                originalUnitPriceSet {
                  shopMoney {
                    amount
                  }
                }
                variant {
                  id
                  title
                  selectedOptions {
                    name
                    value
                  }
                  product {
                    id
                    featuredMedia {
                      preview { image { url(transform: { maxWidth: 160, maxHeight: 160 }) } }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }
  }
`;

interface OrderLookupQueryResult {
  orders: {
    edges: {
      node: {
        id: string;
        name: string;
        phone: string | null;
        shippingAddress: {
          phone: string | null;
          country: string | null;
        } | null;
        lineItems: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          edges: {
            node: {
              id: string;
              title: string;
              quantity: number;
              image: { url: string } | null;
              sku: string | null;
              originalUnitPriceSet: { shopMoney: { amount: string } };
              variant: {
                id: string;
                title: string | null;
                selectedOptions: { name: string; value: string }[];
                product: {
                  id: string;
                  featuredMedia: { preview: { image: { url: string } | null } | null } | null;
                };
              } | null;
            };
          }[];
        };
      };
    }[];
  };
}

export function phoneMatchesOrder(
  order: { phone: string | null; shippingAddress: { phone: string | null } | null },
  targetPhone: string
): boolean {
  // Phone verification uses only order-level fields (order.phone + shipping address). We avoid the
  // `customer` object on purpose — it requires the read_customers / protected-customer-data scope.
  const candidatePhones = [order.phone, order.shippingAddress?.phone].filter(
    (p): p is string => Boolean(p)
  );
  return candidatePhones.some((p) => normalizePhone(p) === targetPhone);
}

/**
 * Looks up an order by order number and verifies the provided phone number matches
 * the phone on file (order-level phone or shipping address). Returns null if no order
 * is found OR if the phone doesn't match — callers must not distinguish between these
 * two cases in the response, to avoid leaking whether an order exists.
 */
export async function findOrderByNumberAndPhone(
  orderNumber: string,
  phoneRaw: string
): Promise<(OrderLookupResultDTO & { shippingAddress: { country: string | null } | null }) | null> {
  const targetPhone = normalizePhone(phoneRaw);
  if (!targetPhone) return null;

  const searchTerm = `#${orderNumber}`;
  const data = await shopifyGraphQL<OrderLookupQueryResult>(ORDER_LOOKUP_QUERY, {
    query: `name:${searchTerm}`,
  });

  const order = data.orders.edges[0]?.node ?? null;

  if (!order || order.name !== searchTerm) return null;
  if (!phoneMatchesOrder(order, targetPhone)) return null;

  let page = order.lineItems.pageInfo;
  while (page?.hasNextPage) {
    if (!page.endCursor) throw new Error("Missing line item cursor");
    const more = await shopifyGraphQL<OrderLookupQueryResult>(ORDER_LOOKUP_QUERY, {
      query: `name:${searchTerm}`, after: page.endCursor,
    });
    const next = more.orders.edges[0]?.node;
    if (!next || next.id !== order.id || !phoneMatchesOrder(next, targetPhone)) return null;
    order.lineItems.edges.push(...next.lineItems.edges);
    page = next.lineItems.pageInfo;
  }

  const lineItems: OrderLineItemDTO[] = order.lineItems.edges
    .filter((e) => e.node.variant !== null)
    .map((e) => {
      const sizeOption = e.node.variant!.selectedOptions.find((o) => SIZE_OPTION_PATTERN.test(o.name));
      return {
        lineItemId: e.node.id,
        productId: e.node.variant!.product.id,
        variantId: e.node.variant!.id,
        title: e.node.title,
        variantTitle: e.node.variant!.title,
        sku: e.node.sku,
        quantity: e.node.quantity,
        price: e.node.originalUnitPriceSet.shopMoney.amount,
        imageUrl: e.node.image?.url ?? e.node.variant!.product.featuredMedia?.preview?.image?.url ?? null,
        originalSize: sizeOption ? parseSizeValue(sizeOption.value) : null,
      };
    });

  return {
    orderId: order.id,
    orderNumber: order.name.replace(/^#/, ""),
    shippingAddress: order.shippingAddress ? { country: order.shippingAddress.country } : null,
    lineItems,
  };
}
