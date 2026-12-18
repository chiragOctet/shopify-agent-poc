"use client";

import { Fragment, useState } from "react";

import { api } from "@/lib/client/state";
import { formatMoney } from "@/lib/money";
import type { CheckoutView } from "@/lib/types";

import { useShop } from "./ShopContext";

/*
 * A checkout made with the buyer's Shop sign-in. Rules from shop.dev/docs/checkout that this card follows:
 *   - show Shop's checkout summary exactly as sent, every warning, and the totals with their labels;
 *   - list the offered payment options and let the buyer choose: never preselect one;
 *   - send the payment once; if the result is unclear, read the checkout again instead of paying again;
 *   - always offer the store's own checkout link too.
 */

const HANDOFF_NOTES: Record<string, (store: string) => string> = {
  checkout_completion_ineligible: (s) =>
    `Paying inside this app needs Shopify's approval, which this app doesn't have yet. Finish on ${s}'s checkout: your items and address are already filled in.`,
  extension_interaction_required: (s) => `${s} needs you to finish a step on its own checkout page.`,
  redirect_to_checkout_required: (s) => `${s} takes payment on its own checkout page.`,
};

export function ShopCheckoutCard({ c, stale }: { c: CheckoutView; stale: boolean }) {
  const { store } = useShop();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [instrumentId, setInstrumentId] = useState<string | null>(null);
  const [changingAddress, setChangingAddress] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const shop = c.shop;

  const run = async (label: string, body: Record<string, unknown>) => {
    setBusy(label);
    setError(null);
    try {
      const { checkout } = await api<{ checkout: CheckoutView }>("/api/checkout", { ...body, checkout: c });
      // Shop's update replies don't repeat the saved addresses; keep the list we have.
      store.setCheckout(shop, { ...checkout, addresses: checkout.addresses ?? c.addresses, payStartedAt: c.payStartedAt });
      return checkout;
    } catch (e) {
      setError((e as Error).message);
      return null;
    } finally {
      setBusy(null);
    }
  };

  const pay = async () => {
    if (!instrumentId) return;
    const after = await run("pay", { action: "pay", instrumentId });
    if (after && after.status !== "completed" && after.status !== "requires_escalation")
      setNote("The payment didn't go through yet. Check the details above, or finish on the store's checkout.");
  };

  const handoff = c.messages.find((m) => HANDOFF_NOTES[m.code]);
  const warnings = c.messages.filter((m) => !HANDOFF_NOTES[m.code]);
  const ready = c.status === "ready_for_complete";
  const escalated = c.status === "requires_escalation";
  const address = c.addresses?.find((a) => a.id === c.addressId);
  const instruments = c.instruments ?? [];

  return (
    <div className={`rounded-xl border border-violet-200 bg-white p-4 text-sm ${stale ? "opacity-60" : ""}`}>
      <div className="mb-2 flex items-center justify-between">
        <div className="flex items-center gap-2 font-semibold text-zinc-900">
          Checkout · {c.shopName}
          <span className="rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-medium text-violet-800">with Shop</span>
        </div>
        {!stale ? (
          <button onClick={() => store.setCheckout(shop, null)} disabled={!!busy} className="text-xs text-zinc-400 hover:text-zinc-700">
            Cancel
          </button>
        ) : (
          <span className="text-xs text-zinc-400">replaced</span>
        )}
      </div>

      <ul className="mb-3 space-y-0.5 text-zinc-700">
        {c.lines.map((l) => (
          <li key={l.lineId} className="flex justify-between gap-2">
            <span className="min-w-0 truncate">
              {l.quantity}× {l.variant ? <span className="font-medium">{l.variant}</span> : null} {l.title}
            </span>
            <span>{formatMoney(l.lineTotal, c.currency)}</span>
          </li>
        ))}
      </ul>

      {/* Delivery address: one of the buyer's saved Shop addresses, copied as-is. */}
      <div className="mb-3 text-xs text-zinc-600">
        {address && !changingAddress ? (
          <div className="flex items-start justify-between gap-2">
            <span>Delivering to {address.label}</span>
            {!stale && (c.addresses?.length ?? 0) > 1 ? (
              <button onClick={() => setChangingAddress(true)} className="shrink-0 underline">
                change
              </button>
            ) : null}
          </div>
        ) : c.addresses?.length ? (
          <select
            className="w-full rounded-lg border border-zinc-300 bg-white px-2 py-1.5 text-sm"
            value={c.addressId ?? ""}
            disabled={!!busy || stale}
            onChange={async (e) => {
              setChangingAddress(false);
              await run("address", { action: "address", addressId: e.target.value });
            }}
          >
            <option value="" disabled>
              Choose a saved Shop address
            </option>
            {c.addresses.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label}
              </option>
            ))}
          </select>
        ) : (
          <span className="text-amber-700">Your Shop account has no saved address. Add one in Shop, or finish on the store&apos;s checkout.</span>
        )}
        {busy === "address" ? <span className="ml-1 text-zinc-400">Updating…</span> : null}
      </div>

      {c.shippingOptions.length ? (
        <div className="mb-3 space-y-1.5">
          {c.shippingOptions.map((o) => (
            <label key={o.id} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 ${o.id === c.selectedOptionId ? "border-zinc-900" : "border-zinc-200"}`}>
              <input
                type="radio"
                className="mt-1"
                checked={o.id === c.selectedOptionId}
                disabled={!!busy || stale}
                onChange={() => run("shipping", { action: "shipping", optionId: o.id })}
              />
              <span className="flex-1">
                <span className="flex justify-between gap-2">
                  <span>{o.title}</span>
                  <span>{o.amount ? formatMoney(o.amount, c.currency) : "Free"}</span>
                </span>
                {o.note ? <span className="block text-xs text-zinc-500">{o.note}</span> : null}
              </span>
            </label>
          ))}
        </div>
      ) : null}

      <div className="space-y-0.5 border-t border-zinc-100 pt-2 text-zinc-700">
        <Row label="Subtotal" value={formatMoney(c.subtotal, c.currency)} />
        {c.shipping !== undefined ? <Row label="Shipping" value={c.shipping ? formatMoney(c.shipping, c.currency) : "Free"} /> : null}
        {c.tax !== undefined ? <Row label="Tax" value={formatMoney(c.tax, c.currency)} /> : null}
        {c.discount ? <Row label="Discount" value={`−${formatMoney(c.discount, c.currency)}`} /> : null}
        <Row label="Total" value={formatMoney(c.total, c.currency)} bold />
      </div>

      {warnings.length ? (
        <ul className="mt-2 space-y-0.5 text-xs text-amber-700">
          {warnings.map((m) => (
            <li key={m.code}>{m.content}</li>
          ))}
        </ul>
      ) : null}

      {!stale && ready ? (
        <div className="mt-3 space-y-2">
          {c.summary ? (
            <div className="rounded-lg bg-zinc-50 px-3 py-2 text-zinc-800">
              <Markdown text={c.summary} />
            </div>
          ) : null}
          {instruments.length ? (
            <fieldset className="space-y-1.5">
              <legend className="mb-1 text-xs font-medium text-zinc-600">Pay with</legend>
              {instruments.map((i) => (
                <label key={i.id} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-2 ${instrumentId === i.id ? "border-violet-600" : "border-zinc-200"}`}>
                  <input type="radio" name={`pay-${c.id}`} checked={instrumentId === i.id} disabled={!!busy} onChange={() => setInstrumentId(i.id)} />
                  <span>{i.label}</span>
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="text-xs text-zinc-500">No Shop Pay option is offered for this checkout. Finish on the store&apos;s checkout.</p>
          )}
          {instruments.length ? (
            <button
              onClick={pay}
              disabled={!instrumentId || !!busy}
              className="w-full rounded-lg bg-[#5a31f4] px-4 py-2.5 font-medium text-white hover:bg-[#4a26d8] disabled:opacity-40"
            >
              {busy === "pay" ? "Paying…" : instrumentId ? `Pay ${formatMoney(c.total, c.currency)} with Shop Pay` : "Choose how to pay"}
            </button>
          ) : null}
        </div>
      ) : null}

      {!stale && escalated ? (
        <p className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900">
          {handoff ? HANDOFF_NOTES[handoff.code](c.shopName) : `${c.shopName} needs you to finish on its own checkout.`}
        </p>
      ) : null}

      {!stale && c.continueUrl ? (
        <div className="mt-2 space-y-2">
          <a
            href={c.continueUrl}
            target="_blank"
            rel="noreferrer"
            onClick={() => store.setCheckout(shop, { ...c, payStartedAt: Date.now() })}
            className={
              ready && instruments.length
                ? "block text-center text-xs text-zinc-500 underline hover:text-zinc-800"
                : "block rounded-lg bg-emerald-600 px-4 py-2.5 text-center font-medium text-white hover:bg-emerald-700"
            }
          >
            {ready && instruments.length ? `Or finish on ${c.shopName}'s checkout` : `Finish on ${c.shopName} →`}
          </a>
          {c.payStartedAt ? (
            <button
              onClick={async () => {
                const after = await run("status", { action: "status" });
                setNote(after && after.status !== "completed" ? "No order from this checkout yet. If you paid, check the store's confirmation email." : null);
              }}
              disabled={!!busy}
              className="w-full rounded-lg border border-zinc-300 px-3 py-2 disabled:opacity-40"
            >
              {busy === "status" ? "Checking…" : "I've paid. Check my order"}
            </button>
          ) : null}
        </div>
      ) : null}

      {note ? <p className="mt-2 text-xs text-zinc-500">{note}</p> : null}
      {error ? (
        <p className="mt-2 text-xs text-red-600">
          {error}{" "}
          {/sign in/i.test(error) ? (
            <a href="/api/auth/shop/login" className="font-medium text-[#5a31f4] underline">
              Sign in with Shop
            </a>
          ) : null}
        </p>
      ) : null}
    </div>
  );
}

function Row({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className={`flex justify-between ${bold ? "pt-1 font-semibold text-zinc-900" : ""}`}>
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

/** Shop's summary is markdown; it uses **bold** and line breaks. Shown as sent, never reworded. */
function Markdown({ text }: { text: string }) {
  return (
    <div className="whitespace-pre-wrap">
      {text.split(/(\*\*[^*]+\*\*)/g).map((chunk, i) =>
        chunk.startsWith("**") && chunk.endsWith("**") ? <strong key={i}>{chunk.slice(2, -2)}</strong> : <Fragment key={i}>{chunk}</Fragment>,
      )}
    </div>
  );
}
