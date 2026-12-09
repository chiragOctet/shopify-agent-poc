"use client";

import type { UIMessage } from "ai";
import { useEffect, useMemo, useState } from "react";

import { api, CHAT_KEY, loadState, useShopState, type ClientState } from "@/lib/client/state";
import type { CheckoutView, ProductCard } from "@/lib/types";

import { CartPanel } from "./CartPanel";
import { Chat } from "./Chat";
import { ProductModal } from "./ProductModal";
import { ShopContext } from "./ShopContext";

/** Client-only shell: reads localStorage once, then renders chat, cart panel and product modal. */
export function App() {
  const [boot, setBoot] = useState<{ state: ClientState; messages: UIMessage[] } | null>(null);
  useEffect(() => {
    let messages: UIMessage[] = [];
    try {
      messages = JSON.parse(localStorage.getItem(CHAT_KEY) ?? "[]");
    } catch {}
    // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage is only readable after mount
    setBoot({ state: loadState(), messages });
  }, []);
  if (!boot) return null;
  return <Shell initial={boot.state} messages={boot.messages} />;
}

function Shell({ initial, messages }: { initial: ClientState; messages: UIMessage[] }) {
  const store = useShopState(initial);
  const [product, setProduct] = useState<ProductCard | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const ctx = useMemo(() => ({ store, openProduct: setProduct, openCart: () => setCartOpen(true) }), [store]);

  // Back from the store's payment page: ask Shopify whether those checkouts became orders.
  const { stateRef, setCheckout } = store;
  useEffect(() => {
    const onFocus = () => {
      for (const c of Object.values(stateRef.current.checkouts) as CheckoutView[]) {
        if (!c.payStartedAt || c.status === "completed" || Date.now() - c.payStartedAt > 2 * 60 * 60 * 1000) continue;
        api<{ checkout: CheckoutView }>("/api/checkout", { action: "status", checkout: c })
          .then(({ checkout }) => setCheckout(c.shop, { ...checkout, payStartedAt: c.payStartedAt }))
          .catch(() => undefined);
      }
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [stateRef, setCheckout]);

  const count = Object.values(store.state.carts).reduce((n, c) => n + c.lines.reduce((m, l) => m + l.quantity, 0), 0);

  return (
    <ShopContext.Provider value={ctx}>
      <div className="flex h-dvh flex-col bg-zinc-50">
        <header className="flex items-center justify-between border-b border-zinc-200 bg-white px-5 py-3">
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-sm font-bold text-white">S</span>
            <span className="font-semibold text-zinc-900">Shopping assistant</span>
            <span className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-500">POC</span>
          </div>
          <button onClick={() => setCartOpen(true)} className="relative rounded-full border border-zinc-300 px-4 py-1.5 text-sm hover:border-zinc-500">
            Cart
            {count ? (
              <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1 text-[11px] font-semibold text-white">
                {count}
              </span>
            ) : null}
          </button>
        </header>
        <main className="min-h-0 flex-1">
          <Chat initialMessages={messages} />
        </main>
      </div>
      {cartOpen ? <CartPanel onClose={() => setCartOpen(false)} /> : null}
      {product ? <ProductModal product={product} onClose={() => setProduct(null)} /> : null}
    </ShopContext.Provider>
  );
}
