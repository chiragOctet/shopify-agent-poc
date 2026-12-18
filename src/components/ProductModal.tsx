"use client";

import { useEffect, useState } from "react";

import { api } from "@/lib/client/state";
import { formatMoney } from "@/lib/money";
import type { CartView, ProductCard, ProductDetail } from "@/lib/types";

import { useCheckoutModes } from "@/lib/client/store-modes";

import { PriceCompare } from "./PriceCompare";
import { CheckoutModeBadge } from "./ProductCard";
import { useShop } from "./ShopContext";

export function ProductModal({
  product,
  initialSelected,
  onClose,
}: {
  product: ProductCard;
  initialSelected?: Record<string, string>;
  onClose: () => void;
}) {
  const { store, openCart } = useShop();
  const [detail, setDetail] = useState<ProductDetail | null>(null);
  const [selected, setSelected] = useState<Record<string, string>>(initialSelected ?? {});
  const [image, setImage] = useState(0);
  const [qty, setQty] = useState(1);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<string | null>(null);
  const modes = useCheckoutModes([product]);

  useEffect(() => {
    let live = true;
    api<{ product: ProductDetail }>("/api/product", { id: product.id, selected })
      .then((r) => {
        if (!live) return;
        setDetail(r.product);
        setError(null);
      })
      .catch((e) => live && setError(e.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [product.id, selected]);

  const shown = detail ?? { ...product, images: product.image ? [product.image] : [] };
  const inCart = (store.state.carts[detail?.shop || product.shop]?.lines ?? []).filter((l) => l.title === shown.title);
  const missing = detail?.options.filter((o) => o.values.length > 1 && !detail.selected[o.name]) ?? [];

  async function add() {
    if (!detail?.variantId) return;
    setAdding(true);
    setError(null);
    try {
      const shop = detail.shop || product.shop;
      const { cart } = await api<{ cart: CartView }>("/api/cart", {
        action: "add",
        shop,
        shopName: detail.brand || product.brand,
        cart: store.stateRef.current.carts[shop],
        variantId: detail.variantId,
        quantity: qty,
      });
      store.setCart(shop, cart);
      // Stay open so another size or colour can be added right away.
      const label = Object.values(detail.selected).join(" / ");
      setAdded(`Added ${qty} × ${label || detail.title}`);
      setQty(1);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setAdding(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/40 sm:items-center" onClick={onClose}>
      <div
        className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-t-2xl bg-white p-5 sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-start justify-between gap-4">
          <div>
            <div className="text-xs font-medium uppercase tracking-wide text-zinc-500">{shown.brand}</div>
            <h2 className="text-lg font-semibold text-zinc-900">{shown.title}</h2>
          </div>
          <button onClick={onClose} className="rounded-full px-2 text-2xl leading-none text-zinc-400 hover:text-zinc-700" aria-label="Close">
            ×
          </button>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <div>
            <div className="aspect-square overflow-hidden rounded-xl bg-zinc-100">
              {shown.images[image] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={shown.images[image]} alt={shown.title} className="h-full w-full object-cover" />
              ) : null}
            </div>
            {shown.images.length > 1 ? (
              <div className="mt-2 flex gap-2 overflow-x-auto">
                {shown.images.map((src, i) => (
                  <button key={src} onClick={() => setImage(i)} className={`h-14 w-14 shrink-0 overflow-hidden rounded-md border ${i === image ? "border-zinc-900" : "border-zinc-200"}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={src} alt="" className="h-full w-full object-cover" />
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          <div className="flex flex-col gap-4">
            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-semibold">{formatMoney(shown.price, shown.currency)}</span>
              {shown.listPrice ? <span className="text-zinc-400 line-through">{formatMoney(shown.listPrice, shown.currency)}</span> : null}
              {detail && !detail.inStock ? <span className="text-sm font-medium text-red-600">Out of stock</span> : null}
            </div>

            {detail?.options.map((o) => (
              <div key={o.name}>
                <div className="mb-1.5 text-sm font-medium text-zinc-700">{o.name}</div>
                <div className="flex flex-wrap gap-2">
                  {o.values.map((v) => {
                    const on = detail.selected[o.name] === v.label;
                    return (
                      <button
                        key={v.label}
                        disabled={loading}
                        onClick={() => {
                          setLoading(true);
                          setAdded(null);
                          setSelected({ ...detail.selected, [o.name]: v.label });
                        }}
                        className={`rounded-lg border px-3 py-1.5 text-sm ${on ? "border-zinc-900 bg-zinc-900 text-white" : "border-zinc-300 text-zinc-800 hover:border-zinc-500"} ${v.available ? "" : "opacity-40 line-through"}`}
                      >
                        {v.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}

            <div className="flex items-center gap-3">
              <div className="flex items-center rounded-lg border border-zinc-300">
                <button className="px-3 py-1.5" onClick={() => setQty(Math.max(1, qty - 1))}>−</button>
                <span className="w-6 text-center text-sm">{qty}</span>
                <button className="px-3 py-1.5" onClick={() => setQty(qty + 1)}>+</button>
              </div>
              <button
                onClick={add}
                disabled={loading || adding || !detail?.variantId || !detail.inStock || missing.length > 0}
                className="flex-1 rounded-lg bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40"
              >
                {adding ? "Adding…" : missing.length ? `Choose ${missing[0].name}` : "Add to cart"}
              </button>
            </div>
            {error ? <p className="text-sm text-red-600">{error}</p> : null}
            {added || inCart.length ? (
              <div className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                {added ? <div className="font-medium">{added} ✓ Pick another size or colour to add more.</div> : null}
                {inCart.length ? (
                  <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-emerald-800">
                    <span>In your cart:</span>
                    {inCart.map((l) => (
                      <span key={l.lineId}>
                        {l.quantity}× {l.variant ?? "item"}
                      </span>
                    ))}
                    <button
                      onClick={() => {
                        onClose();
                        openCart();
                      }}
                      className="ml-auto font-medium underline"
                    >
                      View cart
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}

            {detail ? <PriceCompare productId={detail.id} selected={detail.selected} /> : null}

            {detail?.highlights.length ? (
              <ul className="list-disc space-y-1 pl-5 text-sm text-zinc-700">
                {detail.highlights.map((h) => (
                  <li key={h}>{h}</li>
                ))}
              </ul>
            ) : null}
            {detail?.description ? <p className="whitespace-pre-line text-sm leading-relaxed text-zinc-600">{detail.description}</p> : null}
            {detail && Object.keys(detail.policies).length ? (
              <div className="flex flex-wrap gap-3 text-xs">
                {Object.entries(detail.policies).map(([type, url]) => (
                  <a key={type} href={url} target="_blank" rel="noreferrer" className="text-zinc-500 underline">
                    {type.replace(/_/g, " ")}
                  </a>
                ))}
              </div>
            ) : null}
            <div className="flex items-center gap-2 text-xs text-zinc-400">
              Sold by {shown.brand} · {product.shop}
              <CheckoutModeBadge mode={modes[product.shop]} />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
