"use client";

import { useState } from "react";
import { parseOrderNumber } from "@/lib/orderNumber";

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

interface Shipment {
  status: string;
  pending?: boolean;
  courier?: string;
  contact?: { name: string; tel: string; phone: string } | null;
}

export function StatusForm() {
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Shipment | null>(null);

  async function checkStatus(event: React.FormEvent) {
    event.preventDefault();
    setResult(null);
    setError("");
    const number = parseOrderNumber(input);
    if (!number) {
      setError("Unesite broj porudžbine, na primer 3012 ili #3012.");
      return;
    }

    setLoading(true);
    try {
      const response = await fetch(`/api/status/${number}`, { cache: "no-store" });
      if (response.status === 404) {
        setError("Porudžbina nije pronađena. Proverite broj u potvrdi porudžbine.");
      } else if (response.status === 429) {
        setError("Previše pokušaja. Sačekajte minut i pokušajte ponovo.");
      } else if (response.ok) {
        setResult(await response.json());
      } else {
        setError("Status trenutno nije dostupan. Pokušajte ponovo kasnije.");
      }
    } catch {
      setError("Provera nije uspela. Proverite internet vezu i pokušajte ponovo.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <form onSubmit={checkStatus} className="mt-6">
      <label className="form-label" htmlFor="orderNumber">Broj porudžbine</label>
      <input
        id="orderNumber"
        className="form-input"
        inputMode="numeric"
        placeholder="npr. 3012 ili #3012"
        value={input}
        disabled={loading}
        onChange={event => {
          setInput(event.target.value);
          setError("");
          setResult(null);
        }}
      />
      {error && <p role="alert" className="form-error">{error}</p>}
      <button className="btn-primary mt-4 w-full" type="submit" disabled={loading}>
        {loading ? "Provera…" : "Proveri status"}
      </button>
      <div aria-live="polite">
        {result && (
          <div className="mt-6 border-t border-gray-200 pt-5">
            <p className="text-sm text-gray-500">Porudžbina #{parseOrderNumber(input)}</p>
            <p className="mt-1 font-semibold">
              {labels[result.status] ?? (result.pending
                ? "Pošiljka je u pripremi."
                : "Detalji o isporuci još nisu dostupni.")}
            </p>
            {result.contact ? (
              <p className="mt-2 text-sm">
                {result.contact.name} · <a className="underline" href={`tel:${result.contact.tel}`}>{result.contact.phone}</a>
              </p>
            ) : result.courier && <p className="mt-2 text-sm">{result.courier}</p>}
          </div>
        )}
      </div>
    </form>
  );
}
