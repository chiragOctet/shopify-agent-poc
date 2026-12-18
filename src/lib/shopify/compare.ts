import { openai } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import { z } from "zod";

import { formatMoney } from "../money";
import type { Buyer, DeliveredPrice, Offer, PriceComparison, ProductCard, ProductDetail } from "../types";
import { getProduct, searchProducts } from "./catalog";
import { agentModel, shopifyConfig } from "./config";
import { cancelCheckout, createCart, startCheckout } from "./store";

/*
 * Price comparison across stores. Shopify's Global Catalog does not group the same product from different stores
 * (tested 2026-12-16: "Stanley Quencher" came back as 10 separate products from 10 stores), so we do it ourselves:
 *   1. search the catalog with the product's title, within a price band around its price;
 *   2. keep listings whose titles are close, then ask the model which are really the same product;
 *   Only listings in the opened listing's currency are compared: the catalog also returns stores pricing in EUR, USD,
 *   ZAR and others (seen 2026-12-16), and those amounts can't be compared without a checkout.
 *   3. read each match with the shopper's chosen options (size, colour) to get that variant's price and stock.
 * Steps 1–2 depend only on the product, so they are cached; step 3 runs for each choice of options.
 */

const MAX_MATCHES = 6;
const CACHE_MS = 10 * 60 * 1000;

type Match = { card: ProductCard; sameSize: boolean; note?: string };
const cache = new Map<string, { at: number; matches: Match[]; matchedBy: "ai" | "title"; otherCurrency: number }>();

// ---------- Title matching ----------

const STOP = new Set(
  "the a an and with for of in by to on new pre order preorder po sale free shipping original authentic genuine official india best buy combo"
    .split(" "),
);
const UNIT: Record<string, [string, number]> = {
  ml: ["ml", 1], l: ["ml", 1000], ltr: ["ml", 1000], litre: ["ml", 1000], liter: ["ml", 1000],
  oz: ["oz", 1], g: ["g", 1], gm: ["g", 1], gms: ["g", 1], kg: ["g", 1000],
  mm: ["mm", 1], cm: ["mm", 10], pc: ["pc", 1], pcs: ["pc", 1], pack: ["pc", 1], tb: ["gb", 1024], gb: ["gb", 1],
  mah: ["mah", 1], w: ["w", 1],
};
const SIZE_RE = /(\d+(?:\.\d+)?)\s*(ml|ltr|litre|liter|l|oz|gms|gm|g|kg|mm|cm|pcs|pc|pack|tb|gb|mah|w)\b/gi;

/** Sizes written in a title, in one unit each: "1.2 L" and "1200ml" both become "ml:1200". */
function sizes(title: string) {
  const out = new Set<string>();
  for (const m of title.matchAll(SIZE_RE)) {
    const [unit, mult] = UNIT[m[2].toLowerCase()];
    out.add(`${unit}:${Math.round(parseFloat(m[1]) * mult)}`);
  }
  return out;
}

function words(title: string) {
  return new Set(
    title
      .toLowerCase()
      .replace(SIZE_RE, " ")
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 1 && !STOP.has(w)),
  );
}

function similarity(a: Set<string>, b: Set<string>) {
  if (!a.size || !b.size) return 0;
  let both = 0;
  for (const w of a) if (b.has(w)) both++;
  return both / (a.size + b.size - both);
}

/** Sizes in both titles that share a unit but no value, e.g. 40 oz vs 30 oz. */
function sizeConflict(a: Set<string>, b: Set<string>) {
  const units = (s: Set<string>) => new Set([...s].map((x) => x.split(":")[0]));
  const ua = units(a);
  for (const u of units(b)) {
    if (!ua.has(u)) continue;
    const va = [...a].filter((x) => x.startsWith(u + ":"));
    if (!va.some((x) => b.has(x))) return true;
  }
  return false;
}

/** A search query from the title: drop pre-order tags, bracketed notes and anything after a "|". */
function queryFrom(title: string) {
  const clean = title
    .split("|")[0]
    .replace(/\([^)]*\)|\[[^\]]*\]/g, " ")
    .replace(/\b(pre-?order|po)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
  const short = clean.split(" ").slice(0, 10).join(" ");
  const broad = [...words(clean)].slice(0, 5).join(" ");
  return [...new Set([short, broad].filter(Boolean))];
}

// ---------- Finding matches ----------

const verdict = z.object({
  matches: z.array(
    z.object({
      index: z.number().int(),
      same_product: z.boolean().describe("The same item itself, not an accessory, add-on, part, replica or lookalike"),
      same_size: z.boolean().describe("Same size/capacity/pack as the shopper's product, as far as the titles tell"),
      note: z.string().describe('Only when same_size is false: at most 6 words, e.g. "30 oz, not 40 oz". Otherwise empty.'),
    }),
  ),
});

async function askModel(product: ProductDetail, candidates: ProductCard[]): Promise<Match[] | null> {
  if (!process.env.OPENAI_API_KEY) return null;
  try {
    const { output } = await generateText({
      model: openai(agentModel),
      output: Output.object({ schema: verdict }),
      abortSignal: AbortSignal.timeout(10_000),
      prompt:
        `A shopper is looking at this product:\n"${product.title}" (sold by ${product.brand}, ${formatMoney(product.price, product.currency)})\n` +
        (product.highlights.length ? `Highlights: ${product.highlights.slice(0, 3).join("; ")}\n` : "") +
        `\nWhich of these listings from other stores are the SAME product: same brand and same model or line? ` +
        `A different colour is still the same product. NOT the same: accessories, add-ons, parts, instructions, ` +
        `cases, refills, replicas or scale models, lookalikes, other models, bundles with extra items, other brands. ` +
        `Store names are not brands. If unsure, leave it out. List only the same products.\n\n` +
        candidates.map((c, i) => `${i}. "${c.title}" (sold by ${c.brand}, ${formatMoney(c.price, c.currency)})`).join("\n"),
    });
    return (output?.matches ?? [])
      .filter((m) => m.same_product && candidates[m.index])
      .map((m) => ({ card: candidates[m.index], sameSize: m.same_size, note: (!m.same_size && m.note.trim()) || undefined }));
  } catch (e) {
    console.error("[compare] model check failed", (e as Error).message);
    return null;
  }
}

async function findMatches(product: ProductDetail, buyerIp?: string) {
  const hit = cache.get(product.id);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit;

  const price = product.price ?? 0;
  // The price filter works in the shopper's currency, so it only makes sense when the listing is priced in it.
  const band = price && product.currency === shopifyConfig.currency ? { minPrice: Math.floor(price * 0.4), maxPrice: Math.ceil(price * 2.5) } : {};
  const results = await Promise.all(
    queryFrom(product.title).map((q) => searchProducts(q, { ...band, limit: 20, buyerIp }).catch(() => [] as ProductCard[])),
  );

  const own = { words: words(product.title), sizes: sizes(product.title) };
  const seen = new Set<string>([product.id]);
  let otherCurrency = 0;
  const scored: { card: ProductCard; score: number; conflict: boolean }[] = [];
  for (const card of results.flat()) {
    if (seen.has(card.id) || card.shop === product.shop) continue;
    seen.add(card.id);
    const score = similarity(own.words, words(card.title));
    if (score < 0.2) continue;
    if (card.currency !== product.currency) {
      otherCurrency++;
      continue;
    }
    scored.push({ card, score, conflict: sizeConflict(own.sizes, sizes(card.title)) });
  }
  scored.sort((a, b) => b.score - a.score);
  const candidates = scored.slice(0, 15);

  // One listing per store: a store that lists the product twice keeps its closer title.
  const onePerStore = (ms: Match[]) => {
    const byShop = new Set<string>();
    return ms.filter((m) => !byShop.has(m.card.shop) && byShop.add(m.card.shop));
  };

  const fromModel = candidates.length ? await askModel(product, candidates.map((c) => c.card)) : [];
  const entry = fromModel
    ? { at: Date.now(), matchedBy: "ai" as const, otherCurrency, matches: onePerStore(fromModel) }
    : {
        // No model available: only near-identical titles count.
        at: Date.now(),
        matchedBy: "title" as const,
        otherCurrency,
        matches: onePerStore(
          candidates.filter((c) => c.score >= 0.6).map((c) => ({ card: c.card, sameSize: !c.conflict, note: c.conflict ? "Different size" : undefined })),
        ),
      };
  cache.set(product.id, entry);
  return entry;
}

// ---------- Per-variant prices ----------

/** The match read with the shopper's options, so the price is for the same size or colour. */
async function priceFor(m: Match, selected: Record<string, string>, buyerIp?: string): Promise<Offer> {
  const base: Offer = { ...m.card, inStock: true, current: false, sameSize: m.sameSize, note: m.note };
  if (!Object.keys(selected).length) return base;
  let detail: ProductDetail | null = null;
  try {
    detail = await getProduct(m.card.id, selected, buyerIp);
  } catch {
    detail = await getProduct(m.card.id, {}, buyerIp).catch(() => null);
  }
  if (!detail) return base;
  // Options both listings have (e.g. "Size") must have come back as the shopper chose them.
  const missed = Object.entries(selected).filter(
    ([name, label]) => detail.options.some((o) => o.name === name) && detail.selected[name] !== label,
  );
  return {
    ...base,
    price: detail.price ?? base.price,
    listPrice: detail.listPrice,
    priceFrom: false,
    variantId: detail.variantId ?? base.variantId,
    variantTitle: detail.variantTitle,
    inStock: detail.inStock,
    sameSize: base.sameSize && !missed.length,
    note: missed.length ? `${missed.map(([n, l]) => `${n} ${l}`).join(", ")} not sold here` : base.note,
  };
}

/** The product as other stores sell it, cheapest first, with the opened listing included and marked `current`. */
export async function comparePrices(
  productId: string,
  selected: Record<string, string> = {},
  buyerIp?: string,
): Promise<PriceComparison | null> {
  const product = await getProduct(productId, selected, buyerIp);
  if (!product) return null;
  const { matches, matchedBy, otherCurrency } = await findMatches(product, buyerIp);
  // A price far from the opened listing's is a catalog error or a different item (seen: a ₹2,600 dripper listed at ₹20.58).
  const base = product.price;
  const plausible = (o: Offer) => !base || o.price === undefined || (o.price >= base * 0.25 && o.price <= base * 4);
  const others = (await Promise.all(matches.slice(0, MAX_MATCHES).map((m) => priceFor(m, product.selected, buyerIp)))).filter(plausible);
  const { id, title, brand, shop, price, listPrice, currency, variantId, variantTitle, rating, ratingCount, url, inStock } = product;
  const current: Offer = {
    ...{ id, title, brand, shop, price, listPrice, currency, variantId, variantTitle, rating, ratingCount, url, inStock },
    image: product.images[0] ?? product.image,
    priceFrom: false,
    current: true,
    sameSize: true,
  };
  const offers = [current, ...others].sort((a, b) => {
    // Same size and in stock first, then by price.
    const rank = (o: Offer) => (o.sameSize && o.inStock ? 0 : 1);
    return rank(a) - rank(b) || (a.price ?? Infinity) - (b.price ?? Infinity);
  });
  return { productId, currency: product.currency, offers, matchedBy, otherCurrency };
}

// ---------- Delivered prices ----------

/**
 * The real total at each store for the shopper's address: a one-item cart and checkout are made at the store, read,
 * and cancelled. About four calls per store, so this runs only when the shopper asks.
 */
export async function deliveredPrices(
  offers: { shop: string; shopName: string; variantId: string }[],
  buyer: Buyer,
  buyerIp?: string,
): Promise<DeliveredPrice[]> {
  const o = { buyerIp };
  return Promise.all(
    offers.slice(0, MAX_MATCHES + 1).map(async ({ shop, shopName, variantId }): Promise<DeliveredPrice> => {
      let checkoutId: string | undefined;
      try {
        const cart = await createCart(shop, shopName, [{ variantId, quantity: 1 }], o);
        const c = await startCheckout(shop, shopName, cart.id, buyer, o);
        checkoutId = c.id;
        const chosen = c.shippingOptions.find((s) => s.id === c.selectedOptionId);
        if (!c.shippingOptions.length && !c.total) return { shop, variantId, error: "The store didn't return a total" };
        return {
          shop,
          variantId,
          total: c.total,
          shipping: c.shipping ?? chosen?.amount,
          tax: c.tax,
          cod: !!chosen?.cod && c.shippingOptions.every((s) => s.cod),
        };
      } catch (e) {
        return { shop, variantId, error: (e as Error).message || "Couldn't get a total" };
      } finally {
        // Awaited: on serverless hosts work left running after the response may never finish.
        if (checkoutId) await cancelCheckout(shop, shopName, checkoutId, [], o).catch(() => undefined);
      }
    }),
  );
}
