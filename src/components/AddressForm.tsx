"use client";

import { useState } from "react";

import { market, normalizePhone } from "@/lib/market";
import type { Buyer } from "@/lib/types";

const blank: Buyer = { firstName: "", lastName: "", email: "", phone: "", address1: "", address2: "", city: "", region: "", postalCode: "" };

export function AddressForm({ initial, onSave, busy }: { initial?: Buyer; onSave: (b: Buyer) => void; busy?: boolean }) {
  const [b, setB] = useState<Buyer>(initial ?? blank);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof Buyer) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setB({ ...b, [k]: e.target.value });

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const normalized = normalizePhone(b.phone);
    if (!normalized) return setError(market.phoneError);
    if (!market.postalPattern.test(b.postalCode.trim())) return setError(market.postalError);
    if (!b.region) return setError(`Choose a ${market.regionLabel.toLowerCase()}`);
    setError(null);
    onSave({ ...b, phone: normalized, postalCode: b.postalCode.trim() });
  }

  const input = "w-full rounded-lg border border-zinc-300 px-3 py-2 text-sm outline-none focus:border-zinc-900";
  return (
    <form onSubmit={submit} className="grid grid-cols-2 gap-2">
      <input required placeholder="First name" className={input} value={b.firstName} onChange={set("firstName")} />
      <input required placeholder="Last name" className={input} value={b.lastName} onChange={set("lastName")} />
      <input required type="email" placeholder="Email" className={`${input} col-span-2`} value={b.email} onChange={set("email")} />
      <input required placeholder={market.phoneLabel} type="tel" className={`${input} col-span-2`} value={b.phone} onChange={set("phone")} />
      <input required placeholder="Street address" className={`${input} col-span-2`} value={b.address1} onChange={set("address1")} />
      <input placeholder="Apt, suite, unit (optional)" className={`${input} col-span-2`} value={b.address2} onChange={set("address2")} />
      <input required placeholder="City" className={input} value={b.city} onChange={set("city")} />
      <input required placeholder={market.postalLabel} inputMode="numeric" autoComplete="postal-code" className={input} value={b.postalCode} onChange={set("postalCode")} />
      <select required className={`${input} col-span-2 bg-white`} value={b.region} onChange={set("region")}>
        <option value="">{market.regionLabel}</option>
        {market.regions.map(([code, name]) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </select>
      {error ? <p className="col-span-2 text-sm text-red-600">{error}</p> : null}
      <button disabled={busy} className="col-span-2 rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40">
        {busy ? "Saving…" : "Save address & get totals"}
      </button>
      <p className="col-span-2 text-[11px] text-zinc-400">Saved in this browser only and sent to the store to prefill its checkout.</p>
    </form>
  );
}
