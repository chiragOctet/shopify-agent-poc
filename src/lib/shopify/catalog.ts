import { toMajor, toMinor } from "../money";
import type { ProductCard, ProductDetail } from "../types";
import { shopifyConfig } from "./config";
import { callTool } from "./mcp";

// Global Catalog: products from every Shopify store that ships to the shopper's country.

type M = { amount: number; currency: string };
type Seller = { id?: string; name?: string; domain?: string; url?: string; links?: { type?: string; url?: string }[] };
type Variant = {
  id?: string;
  title?: string;
  price?: M;
  list_price?: M;
  availability?: { available?: boolean };
  seller?: Seller;
  url?: string;
  media?: { url?: string; type?: string }[];
  options?: { name?: string; label?: string }[];
  description?: { plain?: string };
};
type RawProduct = {
  id: string;
  title?: string;
  description?: { plain?: string };
  media?: { url?: string; type?: string }[];
  options?: { name?: string; values?: { label?: string; available?: boolean; exists?: boolean }[] }[];
  selected?: { name?: string; label?: string }[];
  variants?: Variant[];
  price_range?: { min?: M; max?: M };
  rating?: { value?: number; count?: number };
  metadata?: { top_features?: string[] };
};

const money = (m?: M) => (m ? toMajor(m.amount, m.currency) : undefined);
const context = () => ({ address_country: shopifyConfig.country, currency: shopifyConfig.currency });
const signals = (ip?: string) => (ip ? { signals: { "dev.ucp.buyer_ip": ip } } : {});

const isDefault = (o: NonNullable<RawProduct["options"]>[number]) =>
  o.name === "Title" && o.values?.length === 1 && o.values[0].label === "Default Title";

function variantTitle(v: Variant) {
  const parts = (v.options ?? []).filter((o) => o.label && o.label !== "Default Title").map((o) => o.label);
  return parts.length ? parts.join(" / ") : undefined;
}

export function toCard(p: RawProduct): ProductCard {
  const v = p.variants?.[0] ?? {};
  // get_product can return a price_range in another currency than its variants (seen 2026-12-16: LEGO India's
  // range said EUR 54–7,999 while the variant was INR 7,999). Trust the range only when it matches the variant.
  const range = p.price_range;
  const rangeOk = !!range?.min && !!range.max && (!v.price || (range.min.currency === v.price.currency && range.max.currency === v.price.currency));
  const low = rangeOk ? range!.min : v.price;
  const high = rangeOk ? range!.max : undefined;
  const price = money(low);
  const list = money(v.list_price);
  const seller = v.seller ?? {};
  return {
    id: p.id,
    title: p.title ?? "",
    brand: seller.name ?? "",
    shop: seller.domain ?? "",
    image: (v.media ?? p.media ?? []).find((m) => m.url)?.url ?? p.media?.[0]?.url,
    price,
    listPrice: list && price !== undefined && list > price && money(v.price) === price ? list : undefined,
    currency: low?.currency ?? shopifyConfig.currency,
    priceFrom: !!(low && high && low.amount !== high.amount),
    variantId: v.id,
    variantTitle: variantTitle(v),
    rating: p.rating?.value,
    ratingCount: p.rating?.count,
    url: v.url,
  };
}

function plainText(text: string) {
  return text
    .replace(/<li[^>]*>/gi, "\n• ")
    .replace(/<br\s*\/?>|<\/p>|<\/div>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&nbsp;/g, " ")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .filter((l) => l && l !== "•")
    .join("\n");
}

export async function searchProducts(
  query: string,
  opts: { minPrice?: number; maxPrice?: number; limit?: number; localOnly?: boolean; shops?: string[]; buyerIp?: string } = {},
): Promise<ProductCard[]> {
  const filters: Record<string, unknown> = { ships_to: { country: shopifyConfig.country } };
  if (opts.minPrice !== undefined || opts.maxPrice !== undefined) {
    filters.price = {
      ...(opts.minPrice !== undefined ? { min: toMinor(opts.minPrice, shopifyConfig.currency) } : {}),
      ...(opts.maxPrice !== undefined ? { max: toMinor(opts.maxPrice, shopifyConfig.currency) } : {}),
    };
  }
  if (opts.localOnly) filters.ships_from = [{ country: shopifyConfig.country }];
  if (opts.shops?.length) filters.shops = opts.shops;
  const out = await callTool<{ products?: RawProduct[] }>(
    shopifyConfig.catalogUrl,
    "search_catalog",
    {
      catalog: {
        ...(query.trim() ? { query } : {}),
        context: context(),
        filters,
        pagination: { limit: opts.limit ?? 8 },
        ...signals(opts.buyerIp),
      },
    },
    { buyerIp: opts.buyerIp },
  );
  return (out.products ?? []).map(toCard).filter((c) => c.shop && c.variantId);
}

export async function getProduct(
  id: string,
  selected: Record<string, string> = {},
  buyerIp?: string,
): Promise<ProductDetail | null> {
  const sel = Object.entries(selected).map(([name, label]) => ({ name, label }));
  const out = await callTool<{ product?: RawProduct }>(
    shopifyConfig.catalogUrl,
    "get_product",
    { catalog: { id, ...(sel.length ? { selected: sel } : {}), context: context(), ...signals(buyerIp) } },
    { buyerIp },
  );
  const p = out.product;
  if (!p) return null;
  const card = toCard(p);
  const v = p.variants?.[0] ?? {};
  const price = money(v.price);
  const list = money(v.list_price);
  const options = (p.options ?? [])
    .filter((o) => o.name && !isDefault(o))
    .map((o) => ({
      name: o.name!,
      values: (o.values ?? [])
        .filter((x) => x.label && x.exists !== false)
        .map((x) => ({ label: x.label!, available: x.available !== false })),
    }));
  const names = new Set(options.map((o) => o.name));
  const chosen: Record<string, string> = {};
  for (const s of p.selected ?? v.options ?? []) if (s.name && s.label && names.has(s.name)) chosen[s.name] = s.label;
  const images = [...new Set([...(v.media ?? []), ...(p.media ?? [])].filter((m) => m.url && (m.type ?? "image") === "image").map((m) => m.url!))];
  const seller = v.seller ?? {};
  return {
    ...card,
    price: price ?? card.price,
    listPrice: list && price !== undefined && list > price ? list : undefined,
    priceFrom: false,
    images: images.slice(0, 10),
    options,
    selected: chosen,
    inStock: v.availability?.available !== false,
    description: plainText(v.description?.plain || p.description?.plain || "").slice(0, 3000),
    highlights: (p.metadata?.top_features ?? []).slice(0, 6),
    policies: Object.fromEntries((seller.links ?? []).filter((l) => l.type && l.url).map((l) => [l.type!, l.url!])),
  };
}
