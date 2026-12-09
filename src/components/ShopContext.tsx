"use client";

import { createContext, useContext } from "react";

import type { ShopStore } from "@/lib/client/state";
import type { ProductCard } from "@/lib/types";

type Ctx = {
  store: ShopStore;
  openProduct: (p: ProductCard) => void;
  openCart: () => void;
};

export const ShopContext = createContext<Ctx | null>(null);

export function useShop() {
  const ctx = useContext(ShopContext);
  if (!ctx) throw new Error("useShop outside ShopContext");
  return ctx;
}
