"use client";

import Image from "next/image";
import { useState } from "react";
import { parseOrderNumber } from "@/lib/orderNumber";
import { normalizePhone } from "@/lib/phone";
import type { OrderPreviewDTO } from "@/lib/types";

const orderDate = new Intl.DateTimeFormat("sr-Latn-RS", {
  timeZone: "Europe/Belgrade", day: "numeric", month: "long", year: "numeric",
});

function Thumbnail({ url }: { url: string | null }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-gray-100">
      {url && !failed ? (
        <Image alt="" src={url} unoptimized width={56} height={56} className="h-full w-full object-contain"
          onError={() => setFailed(true)} />
      ) : (
        <svg aria-hidden="true" viewBox="0 0 24 24" className="h-6 w-6 text-gray-500" fill="none" stroke="currentColor" strokeWidth="1.4">
          <path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm0 10v10M3 7l9 5 9-5M7.5 4.5l9 5V14" />
        </svg>
      )}
    </span>
  );
}

interface Props {
  onSelect: (number: string, phone: string) => Promise<string | void>;
  onBack?: () => void;
  purpose: "request" | "status";
}

export function OrderFinder({ purpose, onSelect, onBack }: Props) {
  const [byPhone, setByPhone] = useState(true);
  const [phone, setPhone] = useState("");
  const [number, setNumber] = useState("");
  const [orders, setOrders] = useState<OrderPreviewDTO[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [selecting, setSelecting] = useState("");
  const [error, setError] = useState("");
  const [failedOrder, setFailedOrder] = useState("");
  const busy = loading || !!selecting;
  const needPhone = byPhone || purpose === "request";
  const action = purpose === "status" ? "Proveri status" : "Izaberi porudžbinu";

  function reset() {
    setError("");
    setFailedOrder("");
    setOrders(null);
  }

  async function select(orderNumber: string) {
    setSelecting(orderNumber);
    setFailedOrder(orderNumber);
    setError("");
    try {
      const message = await onSelect(orderNumber, phone.trim());
      if (message) setError(message);
    } catch {
      setError("Provera nije uspela. Proverite internet vezu i pokušajte ponovo.");
    } finally {
      setSelecting("");
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy) return;
    reset();
    if (needPhone && !normalizePhone(phone.trim())) {
      setError("Unesite ispravan broj telefona.");
      return;
    }
    if (!byPhone) {
      const parsed = parseOrderNumber(number);
      if (parsed) await select(parsed);
      else setError("Unesite broj porudžbine, na primer 3012 ili #3012.");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/orders/search", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ phone: phone.trim() }),
        cache: "no-store",
      });
      const data = await res.json();
      if (res.status === 202) {
        setError("Porudžbine se ažuriraju. Pokušajte ponovo za minut ili unesite broj porudžbine.");
      } else if (!res.ok) {
        setError(data.error || "Pretraga trenutno nije dostupna.");
      } else {
        setOrders(data.orders);
      }
    } catch {
      setError("Pretraga nije uspela. Proverite internet vezu i pokušajte ponovo.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-5">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid grid-cols-2 rounded-xl bg-gray-100 p-1" role="group" aria-label="Način pretrage">
          {[true, false].map(mode => (
            <button key={String(mode)} type="button" aria-pressed={byPhone === mode} disabled={busy}
              className={`rounded-xl px-1 py-2.5 text-sm ${byPhone === mode ? "bg-white font-semibold shadow-sm" : ""}`}
              onClick={() => { if (mode !== byPhone) { setByPhone(mode); reset(); } }}>
              {mode ? "Broj telefona" : "Broj porudžbine"}
            </button>
          ))}
        </div>
        {!byPhone && (
          <div>
            <label htmlFor="orderNumber" className="form-label">Broj porudžbine iz potvrde</label>
            <input id="orderNumber" className="form-input" inputMode="numeric" placeholder="npr. 3012 ili #3012"
              value={number} disabled={busy} onChange={event => { setNumber(event.target.value); reset(); }} />
          </div>
        )}
        {needPhone && (
          <div>
            <label htmlFor="phone" className="form-label">Telefon korišćen pri poručivanju</label>
            <input id="phone" className="form-input" type="tel" autoComplete="tel" placeholder="npr. 064 123 4567"
              value={phone} maxLength={32} disabled={busy} aria-describedby="phoneHint"
              onChange={event => { setPhone(event.target.value); reset(); }} />
            <p id="phoneHint" className="mt-1.5 text-xs text-gray-500">Za brojeve iz BiH unesite i +387.</p>
          </div>
        )}
        <div className="flex gap-2">
          {onBack && <button type="button" className="btn-secondary" disabled={busy} onClick={onBack}>Nazad</button>}
          <button type="submit" className="btn-primary flex-1" disabled={busy}>
            {loading ? "Pretraga…" : byPhone ? "Pronađi porudžbine" : selecting ? "Provera…" :
              purpose === "status" ? action : "Pronađi porudžbinu"}
          </button>
        </div>
      </form>

      {error && !orders && <p role="alert" className="form-error">{error}</p>}
      <div aria-live="polite">
        {orders && (orders.length === 0 ? (
          <p className="mt-5 text-sm">Nema porudžbina za taj broj. Proverite telefon ili pokušajte preko broja porudžbine.</p>
        ) : (
          <>
            <h2 className="mb-3 mt-6 font-semibold">Izaberite porudžbinu ({orders.length})</h2>
            <ul className="space-y-3">
              {orders.map((order, index) => (
                <li key={order.orderNumber}>
                  <button type="button" disabled={busy} onClick={() => select(order.orderNumber)}
                    className="block w-full rounded-xl border border-gray-200 p-3 text-left transition hover:border-black sm:p-4">
                    <span className="flex flex-wrap items-center justify-between gap-1">
                      <span className="flex items-center gap-2 font-semibold">
                        #{order.orderNumber}
                        {!index && orders.length > 1 && <span className="rounded-full bg-gray-100 px-2 py-1 text-xs font-medium">Najnovija</span>}
                      </span>
                      <time dateTime={order.createdAt} className="text-sm">{orderDate.format(new Date(order.createdAt))}</time>
                    </span>
                    <span className="my-3 block space-y-2">
                      {order.items.map((item, i) => (
                        <span key={i} className="flex items-center gap-3 text-sm">
                          <Thumbnail url={item.imageUrl} />
                          <span className="min-w-0 flex-1 break-words font-medium">
                            {item.title}
                            {item.variantTitle && item.variantTitle !== "Default Title" && (
                              <span className="block text-xs font-normal text-gray-500">{item.variantTitle}</span>
                            )}
                          </span>
                          <span className="shrink-0 text-xs">× {item.quantity}</span>
                        </span>
                      ))}
                      {!order.items.length && <span className="text-sm">Pregled artikala nije dostupan.</span>}
                    </span>
                    <span className="block border-t border-gray-100 pt-2 text-right text-sm font-semibold">
                      {selecting === order.orderNumber ? "Provera…" : <>{action} <span aria-hidden="true">→</span></>}
                    </span>
                  </button>
                  {error && failedOrder === order.orderNumber && <p role="alert" className="form-error">{error}</p>}
                </li>
              ))}
            </ul>
          </>
        ))}
      </div>
    </div>
  );
}
