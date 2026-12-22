"use client";

import { OrderFinder } from "@/components/OrderFinder";
import type { OrderLookupResultDTO } from "@/lib/types";

interface Props {
  onFound: (order: OrderLookupResultDTO, phone: string) => void;
  onBack: () => void;
}

export function Step2Order({ onFound, onBack }: Props) {
  async function selectOrder(orderNumber: string, phone: string) {
    const response = await fetch("/api/orders/lookup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderNumber, phone }),
      cache: "no-store",
    });
    const data = await response.json();
    if (!response.ok) return data.error || "Porudžbina nije pronađena. Proverite podatke.";
    onFound(data.order, phone);
  }

  return (
    <div className="card">
      <h2 className="text-lg font-bold">Pronađite porudžbinu</h2>
      <OrderFinder purpose="request" onSelect={selectOrder} onBack={onBack} />
    </div>
  );
}
