"use client";

import { useState } from "react";
import { preparePhoneSearch } from "./actions";

export function PhoneSearchSetup() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function prepare() {
    setBusy(true);
    setMessage("Učitavanje porudžbina…");
    try {
      while (!await preparePhoneSearch()) {
        setMessage("Učitavanje se nastavlja. Ostavite ovu stranicu otvorenu.");
        await new Promise(resolve => setTimeout(resolve, 1500));
      }
      setMessage("Pretraga po telefonu je spremna.");
    } catch {
      setMessage("Proverite Shopify vezu i migraciju 0009, pa pokrenite pripremu ponovo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card space-y-3">
      <h2 className="text-lg font-semibold">Pretraga po telefonu</h2>
      <p className="text-sm">
        Za primarnu prodavnicu pokrenite pripremu pre prve pretrage i nakon proširenja pristupa starijim porudžbinama.
        Nove porudžbine se zatim dodaju automatski pri pretrazi.
      </p>
      <button type="button" className="btn-secondary" disabled={busy} onClick={prepare}>
        {busy ? "Priprema u toku…" : "Pripremi pretragu"}
      </button>
      <p role="status" className="text-sm">{message}</p>
    </section>
  );
}
