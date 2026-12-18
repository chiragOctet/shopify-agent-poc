"use client";

import { useEffect, useState } from "react";

import type { CheckoutMode, ProductCard } from "../types";

// Which stores can be paid inside the app, remembered in this browser for a day (the server keeps its own copy).
const KEY = "shop-agent:store-modes:v1";
const TTL_MS = 24 * 60 * 60 * 1000;

type Saved = Record<string, { mode: CheckoutMode; at: number }>;

function load(): Saved {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Saved;
  } catch {
    return {};
  }
}

function save(modes: Record<string, CheckoutMode>) {
  const all = load();
  for (const [shop, mode] of Object.entries(modes)) all[shop] = { mode, at: Date.now() };
  localStorage.setItem(KEY, JSON.stringify(all));
}

const inFlight = new Map<string, Promise<Record<string, CheckoutMode>>>();

/** The checkout mode for each product's store: what the product already says, else saved, else asked once. */
export function useCheckoutModes(products: ProductCard[]): Record<string, CheckoutMode> {
  const [fetched, setFetched] = useState<Record<string, CheckoutMode>>({});
  const key = products.map((p) => p.shop).join(",");

  useEffect(() => {
    const saved = load();
    const now = Date.now();
    const fresh: Record<string, CheckoutMode> = {};
    const missing: ProductCard[] = [];
    for (const p of products) {
      if (p.checkoutMode) fresh[p.shop] = p.checkoutMode;
      else if (saved[p.shop] && now - saved[p.shop].at < TTL_MS) fresh[p.shop] = saved[p.shop].mode;
      else if (!missing.some((m) => m.shop === p.shop)) missing.push(p);
    }
    save(Object.fromEntries(products.filter((p) => p.checkoutMode).map((p) => [p.shop, p.checkoutMode!])));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- saved modes are only readable after mount
    setFetched(fresh);
    if (!missing.length) return;
    let live = true;
    const ask = missing.map((p) => ({ shop: p.shop, variantId: p.variantId }));
    const reqKey = ask.map((a) => a.shop).sort().join(",");
    let req = inFlight.get(reqKey);
    if (!req) {
      req = fetch("/api/store-mode", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ products: ask }) })
        .then((r) => r.json())
        .then((d: { modes?: Record<string, CheckoutMode> }) => d.modes ?? {})
        .catch(() => ({}))
        .finally(() => inFlight.delete(reqKey));
      inFlight.set(reqKey, req);
    }
    req.then((modes) => {
      save(modes);
      if (live) setFetched((f) => ({ ...f, ...modes }));
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed by the list of stores
  }, [key]);

  return fetched;
}
