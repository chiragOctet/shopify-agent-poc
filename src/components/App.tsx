"use client";

import type { UIMessage } from "ai";
import { useCallback, useEffect, useMemo, useState } from "react";

import { api, CHAT_KEY, loadState, useShopState, type ClientState } from "@/lib/client/state";
import type { CheckoutView, ProductCard, ShopAccount } from "@/lib/types";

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
  const [product, setProduct] = useState<{ card: ProductCard; selected?: Record<string, string> } | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [account, setAccount] = useState<ShopAccount | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refreshAccount = useCallback(() => {
    fetch("/api/auth/shop/me")
      .then((r) => r.json())
      .then((a: ShopAccount) => setAccount(a))
      .catch(() => setAccount({ signedIn: false, available: false, addresses: [], payment: [] }));
  }, []);
  const { setCheckout: dropCheckout, stateRef: shopStateRef } = store;
  const signOut = useCallback(async () => {
    await fetch("/api/auth/shop/logout", { method: "POST" }).catch(() => undefined);
    // Checkouts made with the Shop sign-in can't be changed once signed out; unpaid ones go away.
    for (const c of Object.values(shopStateRef.current.checkouts) as CheckoutView[])
      if (c.via === "shop" && c.status !== "completed") dropCheckout(c.shop, null);
    refreshAccount();
  }, [refreshAccount, dropCheckout, shopStateRef]);

  // The account, and the result of a sign-in round trip (?shop_signed_in / ?shop_error), once on load.
  useEffect(() => {
    refreshAccount();
    const q = new URLSearchParams(window.location.search);
    const err = q.get("shop_error");
    if (q.has("shop_signed_in") || err) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the URL is only readable after mount
      setNotice(
        err
          ? err === "access_denied"
            ? "Shop sign-in was cancelled."
            : err === "not_configured"
              ? "Shop sign-in isn't set up on this server yet."
              : `Shop sign-in didn't work (${err}).`
          : "Signed in with Shop. Checkout will use your saved Shop address and Shop Pay.",
      );
      window.history.replaceState(null, "", window.location.pathname);
    }
  }, [refreshAccount]);

  const ctx = useMemo(
    () => ({
      store,
      openProduct: (card: ProductCard, selected?: Record<string, string>) => setProduct({ card, selected }),
      openCart: () => setCartOpen(true),
      account,
      refreshAccount,
      signOut,
    }),
    [store, account, refreshAccount, signOut],
  );

  // Back from the store's payment page: ask Shopify whether those checkouts became orders.
  const { stateRef, setCheckout } = store;
  useEffect(() => {
    const onFocus = () => {
      for (const c of Object.values(stateRef.current.checkouts) as CheckoutView[]) {
        if (!c.payStartedAt || c.status === "completed" || Date.now() - c.payStartedAt > 2 * 60 * 60 * 1000) continue;
        api<{ checkout: CheckoutView }>("/api/checkout", { action: "status", checkout: c })
          .then(({ checkout }) => setCheckout(c.shop, { ...checkout, payStartedAt: c.payStartedAt }))
          // Gone on the store's side (expired or replaced): stop asking about it.
          .catch((e: Error) => /does not exist|not.found|expired/i.test(e.message) && setCheckout(c.shop, null));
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
          <div className="flex items-center gap-2">
          <ShopSignIn account={account} onSignOut={signOut} />
          <button onClick={() => setCartOpen(true)} className="relative rounded-full border border-zinc-300 px-4 py-1.5 text-sm hover:border-zinc-500">
            Cart
            {count ? (
              <span className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-emerald-600 px-1 text-[11px] font-semibold text-white">
                {count}
              </span>
            ) : null}
          </button>
          </div>
        </header>
        {notice ? (
          <div className="flex items-center justify-between gap-3 border-b border-zinc-200 bg-violet-50 px-5 py-2 text-sm text-violet-900">
            <span>{notice}</span>
            <button onClick={() => setNotice(null)} className="text-violet-500 hover:text-violet-800" aria-label="Dismiss">
              ×
            </button>
          </div>
        ) : null}
        <main className="min-h-0 flex-1">
          <Chat initialMessages={messages} />
        </main>
      </div>
      {cartOpen ? <CartPanel onClose={() => setCartOpen(false)} /> : null}
      {product ? (
        // Keyed so switching to another store's listing starts fresh.
        <ProductModal
          key={product.card.id + product.card.shop}
          product={product.card}
          initialSelected={product.selected}
          onClose={() => setProduct(null)}
        />
      ) : null}
    </ShopContext.Provider>
  );
}

/** "Sign in with Shop", or who is signed in. Sign-in is a full-page round trip to Shop and back. */
function ShopSignIn({ account, onSignOut }: { account: ShopAccount | null; onSignOut: () => void }) {
  if (!account || !account.available) return null;
  if (!account.signedIn)
    return (
      <a href="/api/auth/shop/login" className="rounded-full bg-[#5a31f4] px-4 py-1.5 text-sm font-medium text-white hover:bg-[#4a26d8]">
        Sign in with Shop
      </a>
    );
  return (
    <span className="flex items-center gap-2 rounded-full bg-violet-50 px-3 py-1.5 text-sm text-violet-900">
      <span className="font-medium">Shop{account.name ? ` · ${account.name}` : ""}</span>
      <button onClick={onSignOut} className="text-xs text-violet-600 underline hover:text-violet-900">
        sign out
      </button>
    </span>
  );
}
