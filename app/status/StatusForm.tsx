"use client";

import { useState } from "react";
import { OrderFinder } from "@/components/OrderFinder";

const eventDate = new Intl.DateTimeFormat("sr-Latn-RS", {
  timeZone: "Europe/Belgrade", day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

interface Shipment {
  statusLabel: string;
  history: { note: string; date: string | null }[];
  courier?: string;
  contact?: { name: string; tel: string; phone: string } | null;
}

export function StatusForm() {
  const [result, setResult] = useState<(Shipment & { orderNumber: string }) | null>(null);

  async function checkStatus(orderNumber: string) {
    const response = await fetch(`/api/status/${orderNumber}`, { cache: "no-store" });
    if (response.status === 404) return "Porudžbina nije pronađena. Proverite broj u potvrdi porudžbine.";
    if (response.status === 429) return "Previše pokušaja. Sačekajte minut i pokušajte ponovo.";
    if (!response.ok) return "Status trenutno nije dostupan. Pokušajte ponovo kasnije.";
    setResult({ ...await response.json(), orderNumber });
  }

  return (
    <>
      <div hidden={!!result}>
        <OrderFinder purpose="status" onSelect={checkStatus} />
      </div>
      <div aria-live="polite">
        {result && (
          <div className="mt-6 border-t border-gray-200 pt-5">
            <p className="text-sm text-gray-500">Porudžbina #{result.orderNumber}</p>
            <p className="mt-1 font-semibold">{result.statusLabel}</p>
            {result.contact ? (
              <p className="mt-2 text-sm">
                {result.contact.name} · <a className="underline" href={`tel:${result.contact.tel}`}>{result.contact.phone}</a>
              </p>
            ) : result.courier && <p className="mt-2 text-sm">{result.courier}</p>}
            {result.history.length > 0 && (
              <section className="mt-6">
                <h2 className="text-sm font-semibold">Istorija pošiljke</h2>
                <ol className="mt-4 text-sm">
                  {result.history.map((event, index) => (
                    <li key={index} className="relative ml-2 border-l border-gray-200 pb-5 pl-5 last:border-transparent last:pb-0">
                      <span aria-hidden="true" className="absolute -left-1.5 top-1 h-3 w-3 rounded-full bg-emerald-700" />
                      <p>{event.note}</p>
                      {event.date && (
                        <time dateTime={event.date} className="mt-1 block text-xs text-gray-500">
                          {eventDate.format(new Date(event.date))}
                        </time>
                      )}
                    </li>
                  ))}
                </ol>
              </section>
            )}
            <button type="button" className="btn-secondary mt-5 w-full" onClick={() => setResult(null)}>
              Nazad na pretragu
            </button>
          </div>
        )}
      </div>
    </>
  );
}
