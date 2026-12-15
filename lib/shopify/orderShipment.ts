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
          trackingInfo { number url }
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
    trackingInfo: { number: string | null; url: string | null }[];
  }[];
}

function slanjePaketaCode(value: string | null) {
  const match = /^(?:https:\/\/(?:www\.)?slanjepaketa\.rs\/tracking\/)?(SPF\d{2,37})\/?(?:[?#].*)?$/i.exec(value?.trim() ?? "");
  return match?.[1].toUpperCase();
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
  // Some fulfillments store a carrier number and a separate SlanjePaketa tracking URL.
  // Extract the code locally. Never fetch a merchant-supplied URL.
  const code = shipment?.trackingInfo
    .map(info => slanjePaketaCode(info.number) ?? slanjePaketaCode(info.url))
    .find(Boolean);
  return {
    status: shipment?.displayStatus ?? order.displayFulfillmentStatus,
    pending: !shipment && order.displayFulfillmentStatus !== "FULFILLED",
    code: code ?? null,
  };
}
