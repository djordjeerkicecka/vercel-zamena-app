"use client";

import { useState } from "react";
import { parseOrderNumber } from "@/lib/orderNumber";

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
          </div>
        )}
      </div>
    </form>
  );
}
