"use client";

import { useCheckoutModes } from "@/lib/client/store-modes";
import { formatMoney } from "@/lib/money";
import type { CheckoutMode, ProductCard as Card } from "@/lib/types";

import { useShop } from "./ShopContext";

export function ProductCard({ product, mode }: { product: Card; mode?: CheckoutMode }) {
  const { openProduct } = useShop();
  return (
    <button
      onClick={() => openProduct(product)}
      className="group flex w-full flex-col overflow-hidden rounded-xl border border-zinc-200 bg-white text-left transition hover:border-zinc-400 hover:shadow-sm"
    >
      <div className="aspect-square w-full overflow-hidden bg-zinc-100">
        {product.image ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={product.image} alt={product.title} className="h-full w-full object-cover transition group-hover:scale-[1.03]" />
        ) : null}
      </div>
      <div className="flex flex-1 flex-col gap-0.5 p-2.5">
        <span className="truncate text-[11px] font-medium uppercase tracking-wide text-zinc-500">{product.brand}</span>
        <span className="line-clamp-2 text-sm leading-snug text-zinc-900">{product.title}</span>
        <div className="mt-auto flex items-baseline gap-1.5 pt-1">
          <span className="text-sm font-semibold text-zinc-900">
            {product.priceFrom ? "from " : ""}
            {formatMoney(product.price, product.currency)}
          </span>
          {product.listPrice ? (
            <span className="text-xs text-zinc-400 line-through">{formatMoney(product.listPrice, product.currency)}</span>
          ) : null}
        </div>
        <CheckoutModeBadge mode={mode ?? product.checkoutMode} />
        {product.rating ? (
          <span className="text-[11px] text-zinc-500">
            ★ {product.rating.toFixed(1)}
            {product.ratingCount ? ` (${product.ratingCount})` : ""}
          </span>
        ) : null}
      </div>
    </button>
  );
}

export function ProductRow({ products }: { products: Card[] }) {
  const modes = useCheckoutModes(products);
  if (!products.length) return <p className="text-sm text-zinc-500">No products found.</p>;
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
      {products.map((p) => (
        <ProductCard key={p.id + p.shop} product={p} mode={modes[p.shop]} />
      ))}
    </div>
  );
}

/** Whether this store's checkout can be paid inside the app (Shop Pay) or only on the store's own page. */
export function CheckoutModeBadge({ mode }: { mode?: CheckoutMode }) {
  if (!mode) return null;
  return mode === "in_app" ? (
    <span title="Checkout can be paid in this app with Shop Pay" className="mt-1 self-start rounded bg-violet-100 px-1.5 py-0.5 text-[10px] font-medium text-violet-800">
      Pay in app
    </span>
  ) : (
    <span title="This store takes payment on its own checkout page" className="mt-1 self-start rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] font-medium text-zinc-600">
      Pays on store site
    </span>
  );
}
