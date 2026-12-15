import { shopifyGraphQL } from "./client";

// This lookup is public. Keep it separate from the phone-verified customer lookup.
const SHIPMENT_QUERY = /* GraphQL */ `
  query OrderShipment($query: String!) {
    orders(first: 1, query: $query) {
      nodes {
        name
        cancelledAt
        displayFulfillmentStatus
        fulfillments(first: 10) {
          createdAt
          status
          displayStatus
          trackingInfo { number }
        }
      }
    }
  }
`;

interface ShipmentOrder {
  name: string;
  cancelledAt: string | null;
  displayFulfillmentStatus: string;
  fulfillments: {
    createdAt: string;
    status: string;
    displayStatus: string | null;
    trackingInfo: { number: string | null }[];
  }[];
}

export async function findOrderShipment(orderNumber: string) {
  const name = `#${orderNumber}`;
  const { orders } = await shopifyGraphQL<{ orders: { nodes: ShipmentOrder[] } }>(
    SHIPMENT_QUERY, { query: `name:${name}` }
  );
  const order = orders.nodes[0];
  // Never use a partial match or confuse the displayed name with Shopify's internal ID.
  if (!order || order.name !== name) return null;
  if (order.cancelledAt) return { status: "CANCELED", pending: false, code: null };

  const shipment = order.fulfillments
    .filter(item => item.status === "SUCCESS")
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
  // Only send SlanjePaketa references to SlanjePaketa, never another carrier's number.
  const code = shipment?.trackingInfo
    .map(info => info.number?.trim().toUpperCase())
    .find(number => number?.startsWith("SPF"));
  return {
    status: shipment?.displayStatus ?? order.displayFulfillmentStatus,
    pending: !shipment && order.displayFulfillmentStatus !== "FULFILLED",
    code: code ?? null,
  };
}
