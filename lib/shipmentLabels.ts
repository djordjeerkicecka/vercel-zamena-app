const labels: Record<string, string> = {
  UNFULFILLED: "Porudžbina još nije poslata.",
  PROCESSING: "Pošiljka je u pripremi.",
  IN_PROGRESS: "Pošiljka je u pripremi.",
  ON_HOLD: "Slanje je privremeno zaustavljeno.",
  SCHEDULED: "Slanje je zakazano.",
  PARTIALLY_FULFILLED: "Deo porudžbine je poslat.",
  FULFILLED: "Porudžbina je obrađena za slanje.",
  MARKED_AS_FULFILLED: "Porudžbina je obrađena za slanje.",
  CONFIRMED: "Slanje je potvrđeno.",
  LABEL_PRINTED: "Pošiljka je spremna za kurira.",
  LABEL_PURCHASED: "Pošiljka je spremna za kurira.",
  CARRIER_PICKED_UP: "Kurir je preuzeo pošiljku.",
  SENT: "Pošiljka je poslata.",
  IN_TRANSIT: "Pošiljka je na putu.",
  OUT_FOR_DELIVERY: "Pošiljka je kod kurira za dostavu.",
  READY_FOR_PICKUP: "Pošiljka je spremna za preuzimanje.",
  PICKED_UP: "Pošiljka je preuzeta.",
  ATTEMPTED_DELIVERY: "Kurir je pokušao dostavu.",
  DELAYED: "Isporuka kasni.",
  DELIVERED: "Pošiljka je isporučena.",
  NOT_DELIVERED: "Pošiljka nije isporučena.",
  RETURN: "Pošiljka se vraća pošiljaocu.",
  CANCELED: "Slanje je otkazano.",
  REJECTED: "Slanje je odbijeno.",
};

export function shipmentLabel(status: string, pending = false) {
  return labels[status] ?? (pending
    ? "Pošiljka je u pripremi."
    : "Detalji o isporuci još nisu dostupni.");
}

// Free-form carrier notes can include the recipient's name, phone and address.
// Keep the timestamp and show only known status codes or approved descriptions.
export function publicShipmentEvent(note: string, status?: string) {
  for (const value of [status, note]) {
    if (!value) continue;
    const code = value.toUpperCase();
    if (Object.hasOwn(labels, code)) return labels[code];
    const description = Object.values(labels).find(label =>
      label.slice(0, -1).toUpperCase() === code.replace(/\.$/, "")
    );
    if (description) return description;
  }
  return "Ažuriran je status pošiljke.";
}
