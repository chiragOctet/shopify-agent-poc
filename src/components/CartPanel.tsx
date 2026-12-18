"use client";

import { useState } from "react";

import { api } from "@/lib/client/state";
import { formatMoney } from "@/lib/money";
import type { CartView, CheckoutView } from "@/lib/types";

import { CheckoutCard } from "./CheckoutCard";
import { useShop } from "./ShopContext";

/** Side panel: one cart per store, each with its own checkout. */
export function CartPanel({ onClose }: { onClose: () => void }) {
  const { store } = useShop();
  const carts = Object.values(store.state.carts);
  const orders = Object.values(store.state.checkouts).filter((c) => c.status === "completed");

  return (
    <aside className="fixed inset-y-0 right-0 z-30 flex w-full max-w-md flex-col border-l border-zinc-200 bg-zinc-50 shadow-xl">
      <div className="flex items-center justify-between border-b border-zinc-200 bg-white px-5 py-4">
        <h2 className="font-semibold">Your carts</h2>
        <button onClick={onClose} className="text-2xl leading-none text-zinc-400 hover:text-zinc-700" aria-label="Close">
          ×
        </button>
      </div>
      <div className="flex-1 space-y-4 overflow-y-auto p-4">
        {!carts.length && !orders.length ? <p className="text-sm text-zinc-500">Your cart is empty. Ask the assistant for something to buy.</p> : null}
        {carts.length > 1 ? (
          <p className="text-xs text-zinc-500">Items from {carts.length} stores: each store has its own checkout and payment.</p>
        ) : null}
        {carts.map((c) => (
          <StoreCart key={c.shop} cart={c} />
        ))}
        {orders.length ? <h3 className="pt-2 text-sm font-semibold text-zinc-700">Orders</h3> : null}
        {orders.map((o) => (
          <CheckoutCard key={o.id} shop={o.shop} />
        ))}
      </div>
    </aside>
  );
}

function StoreCart({ cart }: { cart: CartView }) {
  const { store, account } = useShop();
  const checkout = store.state.checkouts[cart.shop];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function setQty(variantId: string, quantity: number) {
    setBusy(true);
    setError(null);
    try {
      const items = cart.lines.map((l) => ({ variantId: l.variantId, quantity: l.variantId === variantId ? quantity : l.quantity }));
      const r = await api<{ cart: CartView | null }>("/api/cart", { action: "set", cart, items });
      store.setCart(cart.shop, r.cart);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function checkoutNow() {
    setBusy(true);
    setError(null);
    try {
      // Signed in with Shop: Shop MCP checkout with the saved Shop address and Shop Pay. Otherwise a guest checkout.
      const via = account?.signedIn ? "shop" : undefined;
      const { checkout } = await api<{ checkout: CheckoutView }>("/api/checkout", { action: "start", cart, buyer: store.state.buyer, via });
      store.setCheckout(cart.shop, checkout);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="rounded-xl border border-zinc-200 bg-white p-4">
      <div className="mb-3 flex items-baseline justify-between">
        <h3 className="font-semibold text-zinc-900">{cart.shopName}</h3>
        <span className="text-xs text-zinc-400">{cart.shop}</span>
      </div>
      <ul className="space-y-3">
        {cart.lines.map((l) => (
          <li key={l.lineId} className="flex gap-3">
            <div className="h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-zinc-100">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {l.image ? <img src={l.image} alt="" className="h-full w-full object-cover" /> : null}
            </div>
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="line-clamp-2 text-sm leading-snug text-zinc-900">{l.title}</span>
              <span className="text-xs text-zinc-500">
                {l.variant ? <span className="mr-1.5 rounded bg-zinc-100 px-1.5 py-0.5 font-medium text-zinc-700">{l.variant}</span> : null}
                {formatMoney(l.price, cart.currency)} each
              </span>
              <div className="mt-1 flex items-center gap-2">
                <div className="flex items-center rounded-md border border-zinc-300 text-sm">
                  <button disabled={busy} className="px-2" onClick={() => setQty(l.variantId, l.quantity - 1)}>−</button>
                  <span className="w-5 text-center">{l.quantity}</span>
                  <button disabled={busy} className="px-2" onClick={() => setQty(l.variantId, l.quantity + 1)}>+</button>
                </div>
                <button disabled={busy} className="text-xs text-zinc-400 hover:text-red-600" onClick={() => setQty(l.variantId, 0)}>
                  Remove
                </button>
              </div>
            </div>
            <span className="text-sm font-medium">{formatMoney(l.lineTotal, cart.currency)}</span>
          </li>
        ))}
      </ul>
      <div className="mt-3 flex items-center justify-between border-t border-zinc-100 pt-3 text-sm">
        <span className="text-zinc-600">Subtotal</span>
        <span className="font-semibold">{formatMoney(cart.subtotal, cart.currency)}</span>
      </div>
      {error ? <p className="mt-2 text-xs text-red-600">{error}</p> : null}
      {checkout && checkout.status !== "completed" ? (
        <div className="mt-3">
          <CheckoutCard shop={cart.shop} />
        </div>
      ) : (
        <button onClick={checkoutNow} disabled={busy} className="mt-3 w-full rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40">
          {busy ? "Preparing checkout…" : `Checkout with ${cart.shopName}`}
        </button>
      )}
    </section>
  );
}
