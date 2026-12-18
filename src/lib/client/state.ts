"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import type { Buyer, CartView, CheckoutView, ShopState } from "../types";

// Everything lives in this browser's localStorage: carts, checkouts, the saved address and the chat.
const KEY = "shop-agent:state:v1";
export const CHAT_KEY = "shop-agent:chat:v1";

export type ClientState = ShopState & { appliedToolCalls: string[] };
const empty: ClientState = { carts: {}, checkouts: {}, appliedToolCalls: [] };

export function loadState(): ClientState {
  try {
    const saved = { ...empty, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") } as ClientState;
    // Addresses saved before the US switch used `pincode`.
    const b = saved.buyer as (Buyer & { pincode?: string }) | undefined;
    if (b && !b.postalCode && b.pincode) saved.buyer = { ...b, postalCode: b.pincode };
    return saved;
  } catch {
    return empty;
  }
}

export function useShopState(initial: ClientState) {
  const [state, setState] = useState<ClientState>(initial);
  const ref = useRef(state);
  useEffect(() => {
    ref.current = state;
    localStorage.setItem(KEY, JSON.stringify(state));
  }, [state]);

  const setCart = useCallback((shop: string, cart: CartView | null) => {
    setState((s) => {
      const carts = { ...s.carts };
      const checkouts = { ...s.checkouts };
      if (cart) carts[shop] = cart;
      else delete carts[shop];
      // A changed cart makes its checkout stale, unless that checkout already became an order.
      if (!checkouts[shop]?.order) delete checkouts[shop];
      return { ...s, carts, checkouts };
    });
  }, []);

  const setCheckout = useCallback((shop: string, checkout: CheckoutView | null) => {
    setState((s) => {
      const checkouts = { ...s.checkouts };
      const carts = { ...s.carts };
      if (checkout) checkouts[shop] = checkout;
      else delete checkouts[shop];
      // Once the order is placed, the cart is done.
      if (checkout?.status === "completed") delete carts[shop];
      return { ...s, checkouts, carts };
    });
  }, []);

  const setBuyer = useCallback((buyer: Buyer) => setState((s) => ({ ...s, buyer })), []);

  /** Apply a tool's {cart}/{checkout} output once (tool call ids are remembered so a reload doesn't re-apply). */
  const applyToolOutput = useCallback((toolCallId: string, output: unknown) => {
    if (ref.current.appliedToolCalls.includes(toolCallId)) return;
    const out = (output ?? {}) as { cart?: CartView | null; removedShop?: string; checkout?: CheckoutView };
    setState((s) => {
      if (s.appliedToolCalls.includes(toolCallId)) return s;
      const carts = { ...s.carts };
      const checkouts = { ...s.checkouts };
      if (out.cart) {
        carts[out.cart.shop] = out.cart;
        if (!checkouts[out.cart.shop]?.order) delete checkouts[out.cart.shop];
      }
      if (out.removedShop) {
        delete carts[out.removedShop];
        delete checkouts[out.removedShop];
      }
      if (out.checkout) {
        checkouts[out.checkout.shop] = out.checkout;
        if (out.checkout.status === "completed") delete carts[out.checkout.shop];
      }
      return { ...s, carts, checkouts, appliedToolCalls: [...s.appliedToolCalls, toolCallId].slice(-500) };
    });
  }, []);

  const reset = useCallback(() => setState(empty), []);

  return { state, stateRef: ref, setCart, setCheckout, setBuyer, applyToolOutput, reset };
}

export type ShopStore = ReturnType<typeof useShopState>;

export async function api<T>(path: string, body: unknown): Promise<T> {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error ?? `Request failed (${res.status})`);
  return data as T;
}
