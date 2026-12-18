"use client";

import { useState } from "react";

import { api } from "@/lib/client/state";
import { market } from "@/lib/market";
import { formatMoney } from "@/lib/money";
import type { Buyer, CartView, CheckoutView, OrderView } from "@/lib/types";

import { AddressForm } from "./AddressForm";
import { ShopCheckoutCard } from "./ShopCheckoutCard";
import { useShop } from "./ShopContext";

// Messages that only mean "finish on the store's page". Shown as one friendly line instead of errors.
const HANDOFF = new Set(["redirect_to_checkout_required", "extension_interaction_required"]);

/**
 * One store's checkout. A guest checkout gets address, shipping, totals and the hand-off to the store's own payment
 * page here; a checkout made with Shop sign-in is shown by ShopCheckoutCard. Placed orders look the same for both.
 */
export function CheckoutCard({ shop, snapshot }: { shop: string; snapshot?: CheckoutView }) {
  const { store, account } = useShop();
  const live = store.state.checkouts[shop];
  const c = live ?? snapshot;
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editAddress, setEditAddress] = useState(false);
  const [order, setOrder] = useState<OrderView | null>(null);
  const [orderNote, setOrderNote] = useState<string | null>(null);

  if (!c) return null;
  const stale = !live;
  const buyer = store.state.buyer;

  const run = async (label: string, fn: () => Promise<void>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const restart = (b: Buyer) =>
    run("address", async () => {
      store.setBuyer(b);
      const cart = store.stateRef.current.carts[shop];
      if (!cart) throw new Error("The cart for this store is empty");
      const { checkout } = await api<{ checkout: CheckoutView }>("/api/checkout", { action: "start", cart, buyer: b });
      store.setCheckout(shop, checkout);
      setEditAddress(false);
    });

  const choose = (optionId: string) =>
    run("shipping", async () => {
      const { checkout } = await api<{ checkout: CheckoutView }>("/api/checkout", { action: "shipping", checkout: c, optionId, buyer });
      store.setCheckout(shop, { ...checkout, payStartedAt: c.payStartedAt });
    });

  const checkStatus = () =>
    run("status", async () => {
      const { checkout } = await api<{ checkout: CheckoutView }>("/api/checkout", { action: "status", checkout: c });
      store.setCheckout(shop, { ...checkout, payStartedAt: c.payStartedAt });
      if (checkout.status !== "completed")
        setOrderNote(
          "The store hasn't reported an order for this checkout yet. If you paid, check the store's confirmation email; some stores use their own checkout, which doesn't report back here.",
        );
      else setOrderNote(null);
    });

  const track = () =>
    run("order", async () => {
      const r = await api<{ order?: OrderView; disabled?: boolean }>("/api/order", { shop, orderId: c.order!.id });
      if (r.disabled) setOrderNote("Order tracking turns on once Shopify grants this app order access. Use the store's order page meanwhile.");
      else if (r.order) setOrder(r.order);
    });

  const cancel = () =>
    run("cancel", async () => {
      // Cancelling removes the cart on Shopify's side too; the route puts the same items into a new cart.
      const { cart } = await api<{ cart: CartView | null }>("/api/checkout", { action: "cancel", checkout: c, keepCart: true });
      store.setCart(shop, cart);
      store.setCheckout(shop, null);
    });

  const otherBlocks = c.messages.filter((m) => !HANDOFF.has(m.code) && !/address|contact/.test(m.code));
  const needsAddress = !c.hasAddress;

  if (c.status === "completed") {
    return (
      <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm">
        <div className="font-semibold text-emerald-900">Order placed with {c.shopName} {c.order?.label ? `· ${c.order.label}` : ""}</div>
        <div className="mt-1 text-emerald-800">Total {formatMoney(c.total, c.currency)}</div>
        <div className="mt-3 flex flex-wrap gap-2">
          {c.order?.permalinkUrl ? (
            <a href={c.order.permalinkUrl} target="_blank" rel="noreferrer" className="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-emerald-900">
              Order page
            </a>
          ) : null}
          <button onClick={track} disabled={!!busy} className="rounded-lg bg-emerald-700 px-3 py-1.5 text-white disabled:opacity-50">
            {busy === "order" ? "Checking…" : "Track delivery"}
          </button>
        </div>
        {order ? (
          <div className="mt-3 space-y-1 text-emerald-900">
            {order.lines.map((l) => (
              <div key={l.title}>
                {l.quantity}× {l.title} {l.status ? `· ${l.status}` : ""}
              </div>
            ))}
            {order.events.length ? (
              order.events.map((e, i) => (
                <div key={i} className="text-xs">
                  {e.type.replace(/_/g, " ")} {e.at ? `· ${new Date(e.at).toLocaleString(market.locale)}` : ""}{" "}
                  {e.trackingUrl ? (
                    <a className="underline" href={e.trackingUrl} target="_blank" rel="noreferrer">
                      track {e.carrier ?? ""}
                    </a>
                  ) : null}
                </div>
              ))
            ) : (
              <div className="text-xs">Not shipped yet.</div>
            )}
          </div>
        ) : null}
        {orderNote ? <p className="mt-2 text-xs text-emerald-800">{orderNote}</p> : null}
        {error ? <p className="mt-2 text-xs text-red-600">{error}</p> : null}
      </div>
    );
  }

  if (c.via === "shop") return <ShopCheckoutCard c={c} stale={stale} />;

  return (
    <div className={`rounded-xl border border-zinc-200 bg-white p-4 text-sm ${stale ? "opacity-60" : ""}`}>
      <div className="mb-2 flex items-center justify-between">
        <div className="font-semibold text-zinc-900">Checkout · {c.shopName}</div>
        {!stale ? (
          <button onClick={cancel} disabled={!!busy} className="text-xs text-zinc-400 hover:text-zinc-700">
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

      {!stale && (needsAddress || editAddress) ? (
        <div className="mb-3">
          <div className="mb-2 text-zinc-600">{buyer && !editAddress ? "Use your saved address to get shipping and the final total." : "Where should it be delivered?"}</div>
          {buyer && !editAddress ? (
            <div className="flex gap-2">
              <button onClick={() => restart(buyer)} disabled={!!busy} className="rounded-lg bg-zinc-900 px-3 py-2 text-white disabled:opacity-40">
                {busy === "address" ? "Updating…" : `Deliver to ${buyer.city} ${buyer.postalCode}`}
              </button>
              <button onClick={() => setEditAddress(true)} className="rounded-lg border border-zinc-300 px-3 py-2">
                Change
              </button>
            </div>
          ) : (
            <AddressForm initial={buyer} onSave={restart} busy={busy === "address"} />
          )}
        </div>
      ) : null}

      {!needsAddress && buyer && !editAddress ? (
        <div className="mb-3 flex items-center justify-between text-xs text-zinc-500">
          <span>
            Delivering to {buyer.firstName}, {buyer.city} {buyer.postalCode}
          </span>
          {!stale ? (
            <button onClick={() => setEditAddress(true)} className="underline">
              change
            </button>
          ) : null}
        </div>
      ) : null}

      {c.shippingOptions.length ? (
        <div className="mb-3 space-y-1.5">
          {c.shippingOptions.map((o) => (
            <label key={o.id} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 ${o.id === c.selectedOptionId ? "border-zinc-900" : "border-zinc-200"}`}>
              <input type="radio" className="mt-1" checked={o.id === c.selectedOptionId} disabled={!!busy || stale} onChange={() => choose(o.id)} />
              <span className="flex-1">
                <span className="flex justify-between gap-2">
                  <span>
                    {o.title} {o.cod ? <span className="ml-1 rounded bg-amber-100 px-1.5 text-[10px] font-medium text-amber-800">COD</span> : null}
                  </span>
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
        {c.tax ? <Row label="Tax" value={formatMoney(c.tax, c.currency)} /> : null}
        {c.discount ? <Row label="Discount" value={`−${formatMoney(c.discount, c.currency)}`} /> : null}
        <Row label={needsAddress ? "Total (before shipping)" : "Total"} value={formatMoney(c.total, c.currency)} bold />
      </div>

      {otherBlocks.length ? (
        <ul className="mt-2 space-y-0.5 text-xs text-amber-700">
          {otherBlocks.map((m) => (
            <li key={m.code}>{m.content}</li>
          ))}
        </ul>
      ) : null}

      {!stale && c.continueUrl ? (
        <div className="mt-3 space-y-2">
          <a
            href={c.continueUrl}
            target="_blank"
            rel="noreferrer"
            onClick={(e) => {
              if (busy) return e.preventDefault();
              store.setCheckout(shop, { ...c, payStartedAt: Date.now() });
            }}
            aria-disabled={!!busy}
            className={`block rounded-lg px-4 py-2.5 text-center font-medium text-white ${busy ? "pointer-events-none bg-emerald-300" : "bg-emerald-600 hover:bg-emerald-700"}`}
          >
            {busy ? "Updating checkout…" : `Pay on ${c.shopName} →`}
          </a>
          <p className="text-[11px] text-zinc-500">
            You&apos;ll pay on {c.shopName}&apos;s own checkout ({market.payMethods}). Your items{needsAddress ? "" : " and address"} are already filled in.
          </p>
          {account?.available && !account.signedIn ? (
            <p className="text-[11px] text-zinc-500">
              <a href="/api/auth/shop/login" className="font-medium text-[#5a31f4] underline">
                Sign in with Shop
              </a>{" "}
              to use your saved address and Shop Pay.
            </p>
          ) : null}
          {c.payStartedAt ? (
            <button onClick={checkStatus} disabled={!!busy} className="w-full rounded-lg border border-zinc-300 px-3 py-2 disabled:opacity-40">
              {busy === "status" ? "Checking…" : "I've paid. Check my order"}
            </button>
          ) : null}
        </div>
      ) : null}
      {orderNote ? <p className="mt-2 text-xs text-zinc-500">{orderNote}</p> : null}
      {error ? <p className="mt-2 text-xs text-red-600">{error}</p> : null}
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
