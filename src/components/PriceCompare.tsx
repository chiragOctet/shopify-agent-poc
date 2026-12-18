"use client";

import { useEffect, useState } from "react";

import { api } from "@/lib/client/state";
import { market } from "@/lib/market";
import { formatMoney } from "@/lib/money";
import type { DeliveredPrice, Offer, PriceComparison } from "@/lib/types";

import { useShop } from "./ShopContext";

/** Product window section: fetches the comparison for the chosen options and can add delivered totals. */
export function PriceCompare({ productId, selected }: { productId: string; selected: Record<string, string> }) {
  const { store } = useShop();
  const key = JSON.stringify(selected);
  const [result, setResult] = useState<{ key: string; comparison?: PriceComparison; error?: string } | null>(null);
  const [delivered, setDelivered] = useState<{ key: string; prices: DeliveredPrice[] } | null>(null);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let live = true;
    api<{ comparison: PriceComparison }>("/api/compare", { id: productId, selected: JSON.parse(key) })
      .then((r) => live && setResult({ key, comparison: r.comparison }))
      .catch((e) => live && setResult({ key, error: (e as Error).message }));
    return () => {
      live = false;
    };
  }, [productId, key]);

  const loading = result?.key !== key;
  const comparison = loading ? undefined : result?.comparison;
  const buyer = store.state.buyer;

  async function checkDelivered() {
    if (!comparison || !buyer) return;
    setChecking(true);
    try {
      const offers = comparison.offers
        .filter((o) => o.inStock && o.sameSize && o.variantId)
        .map((o) => ({ shop: o.shop, shopName: o.brand, variantId: o.variantId! }));
      const { prices } = await api<{ prices: DeliveredPrice[] }>("/api/compare", { action: "delivered", offers, buyer });
      setDelivered({ key, prices });
    } catch (e) {
      setDelivered({ key, prices: [{ shop: "", variantId: "", error: (e as Error).message }] });
    } finally {
      setChecking(false);
    }
  }

  return (
    <section className="rounded-xl border border-zinc-200 p-3">
      <h3 className="text-sm font-semibold text-zinc-900">Compare prices</h3>
      {loading ? (
        <div className="mt-2 space-y-2">
          <p className="text-xs text-zinc-500">Looking for this product at other stores…</p>
          <div className="h-10 animate-pulse rounded-lg bg-zinc-100" />
          <div className="h-10 animate-pulse rounded-lg bg-zinc-100" />
        </div>
      ) : result?.error ? (
        <p className="mt-1 text-xs text-red-600">Couldn&apos;t compare: {result.error}</p>
      ) : comparison ? (
        <>
          <CompareList comparison={comparison} delivered={delivered?.key === key ? delivered.prices : undefined} selected={selected} />
          {comparison.offers.length > 1 ? (
            buyer ? (
              <button
                onClick={checkDelivered}
                disabled={checking}
                className="mt-2 w-full rounded-lg border border-zinc-300 px-3 py-1.5 text-xs font-medium text-zinc-700 hover:border-zinc-500 disabled:opacity-50"
              >
                {checking ? "Asking each store for shipping…" : `Compare with delivery to ${buyer.postalCode}`}
              </button>
            ) : (
              <p className="mt-2 text-[11px] text-zinc-500">Shipping isn&apos;t included. Add a delivery address at checkout to compare totals.</p>
            )
          ) : null}
        </>
      ) : null}
    </section>
  );
}

/** The comparison rows. Used in the product window and in the chat (compare_prices). */
export function CompareList({
  comparison,
  delivered,
  selected = {},
}: {
  comparison: PriceComparison;
  delivered?: DeliveredPrice[];
  selected?: Record<string, string>;
}) {
  const { openProduct } = useShop();
  const { offers, currency } = comparison;
  const current = offers.find((o) => o.current);
  const others = offers.length - 1;
  const skipped = comparison.otherCurrency ? (
    <p className="mt-1 text-[11px] text-zinc-400">
      {comparison.otherCurrency} similar {comparison.otherCurrency === 1 ? "listing is" : "listings are"} priced in another currency and not compared.
    </p>
  ) : null;
  if (!others)
    return (
      <>
        <p className="mt-1 text-xs text-zinc-500">Not found at other Shopify stores that deliver to {market.name}.</p>
        {skipped}
      </>
    );

  const fair = offers.filter((o) => o.inStock && o.sameSize && o.price !== undefined);
  const cheapest = fair.length > 1 ? fair.reduce((a, b) => (b.price! < a.price! ? b : a)) : undefined;
  const totals = (delivered ?? []).filter((d) => d.total !== undefined);
  const cheapestDelivered = totals.length > 1 ? totals.reduce((a, b) => (b.total! < a.total! ? b : a)) : undefined;
  const failed = (delivered ?? []).find((d) => !d.shop && d.error);

  return (
    <div className="mt-1">
      <p className="mb-2 text-xs text-zinc-500">
        Same product at {others} other {others === 1 ? "store" : "stores"}
        {Object.keys(selected).length ? `, for ${Object.values(selected).join(" / ")}` : ""}
        {comparison.matchedBy === "title" ? " (matched by title, please check)" : ""}
      </p>
      <ul className="divide-y divide-zinc-100">
        {offers.map((o) => (
          <Row
            key={o.id + o.shop}
            offer={o}
            currency={currency}
            base={current?.price}
            cheapest={o === cheapest}
            delivered={delivered?.find((d) => d.shop === o.shop)}
            cheapestDelivered={!!cheapestDelivered && cheapestDelivered.shop === o.shop}
            onOpen={o.current ? undefined : () => openProduct(o, selected)}
          />
        ))}
      </ul>
      {skipped}
      {failed ? <p className="mt-1 text-[11px] text-red-600">Couldn&apos;t get delivered prices: {failed.error}</p> : null}
    </div>
  );
}

function Row({
  offer: o,
  currency,
  base,
  cheapest,
  delivered,
  cheapestDelivered,
  onOpen,
}: {
  offer: Offer;
  currency: string;
  base?: number;
  cheapest: boolean;
  delivered?: DeliveredPrice;
  cheapestDelivered: boolean;
  onOpen?: () => void;
}) {
  const diff = !o.current && base !== undefined && o.price !== undefined ? o.price - base : 0;
  const dim = !o.inStock || !o.sameSize;
  const body = (
    <div className={`flex items-center gap-2.5 py-2 ${dim ? "opacity-60" : ""}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      {o.image ? <img src={o.image} alt="" className="h-9 w-9 shrink-0 rounded-md object-cover" /> : <span className="h-9 w-9 shrink-0 rounded-md bg-zinc-100" />}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-sm font-medium text-zinc-900">{o.brand}</span>
          {o.current ? <Badge tone="zinc">This listing</Badge> : null}
          {cheapest ? <Badge tone="green">Lowest price</Badge> : null}
          {cheapestDelivered ? <Badge tone="green">Lowest delivered</Badge> : null}
        </div>
        <div className="truncate text-[11px] text-zinc-500">
          {!o.inStock ? "Out of stock · " : ""}
          {o.note ?? o.variantTitle ?? o.title}
        </div>
      </div>
      <div className="shrink-0 text-right">
        <div className="text-sm font-semibold text-zinc-900">
          {o.priceFrom ? "from " : ""}
          {formatMoney(o.price, currency)}
        </div>
        {diff ? (
          <div className={`text-[11px] ${diff < 0 ? "font-medium text-emerald-700" : "text-zinc-500"}`}>
            {formatMoney(Math.abs(diff), currency)} {diff < 0 ? "less" : "more"}
          </div>
        ) : null}
        {delivered?.total !== undefined ? (
          <div className="text-[11px] text-zinc-600">
            {formatMoney(delivered.total, currency)} delivered
            {delivered.shipping ? ` (${formatMoney(delivered.shipping, currency)} ship)` : delivered.shipping === 0 ? " (free ship)" : ""}
            {delivered.cod ? " · COD only" : ""}
          </div>
        ) : delivered?.error ? (
          <div className="text-[11px] text-zinc-400">No delivered price</div>
        ) : null}
      </div>
    </div>
  );
  return (
    <li>
      {onOpen ? (
        <button onClick={onOpen} className="w-full rounded-md text-left hover:bg-zinc-50">
          {body}
        </button>
      ) : (
        body
      )}
    </li>
  );
}

function Badge({ tone, children }: { tone: "green" | "zinc"; children: React.ReactNode }) {
  const c = tone === "green" ? "bg-emerald-50 text-emerald-800" : "bg-zinc-100 text-zinc-600";
  return <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${c}`}>{children}</span>;
}
