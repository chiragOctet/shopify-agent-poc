"use client";

import { createContext, useContext } from "react";

import type { ShopStore } from "@/lib/client/state";
import type { ProductCard, ShopAccount } from "@/lib/types";

type Ctx = {
  store: ShopStore;
  /** Open the product window; `selected` preselects options (e.g. the same size when switching stores). */
  openProduct: (p: ProductCard, selected?: Record<string, string>) => void;
  openCart: () => void;
  /** The buyer's Shop sign-in (null while loading). */
  account: ShopAccount | null;
  refreshAccount: () => void;
  signOut: () => Promise<void>;
};

export const ShopContext = createContext<Ctx | null>(null);

export function useShop() {
  const ctx = useContext(ShopContext);
  if (!ctx) throw new Error("useShop outside ShopContext");
  return ctx;
}
