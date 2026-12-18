import { toMajor } from "../money";
import type { Buyer, CartLine, CartView, CheckoutView, OrderView, ShippingOption } from "../types";
import { shopifyConfig } from "./config";
import { recordCheckoutMode } from "../shop/store-mode";
import { callTool, ShopifyError, storeEndpoint } from "./mcp";

// One store's own UCP endpoint (https://{shop}/api/ucp/mcp): cart, checkout, store Q&A and orders.
// Each cart and checkout belongs to one store, so a three-store basket is three carts.

type M = number;
type RawTotal = { type: string; amount: M; display_text?: string };
type RawLine = {
  id: string;
  item: { id: string; title?: string; price?: M; image_url?: string };
  quantity: number;
  totals?: RawTotal[];
};
type RawCart = { id: string; currency: string; line_items?: RawLine[]; totals?: RawTotal[] };
type RawOption = { id: string; title: string; description?: { plain?: string }; totals?: RawTotal[] };
type RawGroup = { id: string; line_item_ids?: string[]; selected_option_id?: string; options?: RawOption[] };
type RawMethod = {
  id?: string;
  type: string;
  line_item_ids?: string[];
  selected_destination_id?: string;
  destinations?: Record<string, unknown>[];
  groups?: RawGroup[];
};
export type RawCheckout = RawCart & {
  status: string;
  buyer?: { email?: string; phone_number?: string; first_name?: string; last_name?: string };
  fulfillment?: { methods?: RawMethod[] };
  messages?: { code: string; content: string; severity: string }[];
  continue_url?: string;
  order?: { id: string; label?: string; permalink_url?: string };
  expires_at?: string;
  links?: { type: string; title: string; url: string }[];
};

type Opts = { buyerIp?: string };
const ctx = () => ({ address_country: shopifyConfig.country });
const total = (totals: RawTotal[] | undefined, type: string) => totals?.find((t) => t.type === type)?.amount;
const COD = /cash\s*on\s*delivery|\bcod\b/i;

/** Shopify titles cart lines "Product - M / White": split off the variant so the UI can show it. */
function splitTitle(full: string): { title: string; variant?: string } {
  const at = full.lastIndexOf(" - ");
  if (at <= 0) return { title: full };
  const variant = full.slice(at + 3).trim();
  return variant && variant !== "Default Title" ? { title: full.slice(0, at), variant } : { title: full.slice(0, at) };
}

function lines(raw: RawLine[] | undefined, currency: string): CartLine[] {
  return (raw ?? []).map((l) => ({
    lineId: l.id,
    variantId: l.item.id,
    ...splitTitle(l.item.title ?? ""),
    image: l.item.image_url,
    price: toMajor(l.item.price ?? 0, currency),
    quantity: l.quantity,
    lineTotal: toMajor(total(l.totals, "total") ?? (l.item.price ?? 0) * l.quantity, currency),
  }))
    // Shopify reorders lines on every update; a stable order keeps the cart from jumping around.
    .sort((x, y) => x.title.localeCompare(y.title) || (x.variant ?? "").localeCompare(y.variant ?? "", undefined, { numeric: true }));
}

function cartView(raw: RawCart, shop: string, shopName: string): CartView {
  return {
    shop,
    shopName,
    id: raw.id,
    currency: raw.currency,
    lines: lines(raw.line_items, raw.currency),
    subtotal: toMajor(total(raw.totals, "subtotal") ?? 0, raw.currency),
    total: toMajor(total(raw.totals, "total") ?? 0, raw.currency),
  };
}

export function checkoutView(raw: RawCheckout, shop: string, shopName: string, cartId?: string): CheckoutView {
  const c = raw.currency;
  const method = raw.fulfillment?.methods?.find((m) => m.type === "shipping");
  const group = method?.groups?.[0];
  const options: ShippingOption[] = (group?.options ?? []).map((o) => ({
    id: o.id,
    title: o.title,
    amount: toMajor(total(o.totals, "total") ?? 0, c),
    cod: COD.test(o.title),
    note: o.description?.plain,
  }));
  recordCheckoutMode(shop, raw.messages ?? [], false); // a guest checkout can only show that a store needs its page
  const opt = (t: string) => {
    const a = total(raw.totals, t);
    return a === undefined ? undefined : toMajor(a, c);
  };
  return {
    shop,
    shopName,
    id: raw.id,
    cartId,
    status: raw.status,
    currency: c,
    lines: lines(raw.line_items, c),
    subtotal: opt("subtotal") ?? 0,
    shipping: opt("fulfillment"),
    tax: opt("tax"),
    discount: opt("discount") === undefined ? undefined : Math.abs(opt("discount")!),
    total: opt("total") ?? 0,
    shippingOptions: options,
    selectedOptionId: group?.selected_option_id,
    hasAddress: !!method?.destinations?.length,
    messages: (raw.messages ?? []).map((m) => ({ code: m.code, content: m.content, severity: m.severity })),
    continueUrl: raw.continue_url,
    order: raw.order ? { id: raw.order.id, label: raw.order.label, permalinkUrl: raw.order.permalink_url } : undefined,
    expiresAt: raw.expires_at,
    policies: raw.links ?? [],
  };
}

// ---------- Cart ----------

export async function createCart(shop: string, shopName: string, items: { variantId: string; quantity: number }[], o: Opts = {}) {
  const raw = await callTool<RawCart>(
    storeEndpoint(shop),
    "create_cart",
    { cart: { line_items: items.map((i) => ({ item: { id: i.variantId }, quantity: i.quantity })), context: ctx() } },
    o,
  );
  return cartView(raw, shop, shopName);
}

export async function getCart(shop: string, shopName: string, cartId: string, o: Opts = {}) {
  return cartView(await callTool<RawCart>(storeEndpoint(shop), "get_cart", { id: cartId }, o), shop, shopName);
}

/** Replace the cart's items (update_cart is a full replace). An empty list cancels the cart and returns null. */
export async function setCartItems(
  shop: string,
  shopName: string,
  cartId: string,
  items: { variantId: string; quantity: number }[],
  o: Opts = {},
): Promise<CartView | null> {
  const kept = items.filter((i) => i.quantity > 0);
  if (!kept.length) {
    await callTool(storeEndpoint(shop), "cancel_cart", { id: cartId }, { ...o, idempotent: true }).catch(() => undefined);
    return null;
  }
  try {
    const raw = await callTool<RawCart>(
      storeEndpoint(shop),
      "update_cart",
      { id: cartId, cart: { line_items: kept.map((i) => ({ item: { id: i.variantId }, quantity: i.quantity })), context: ctx() } },
      o,
    );
    return cartView(raw, shop, shopName);
  } catch (e) {
    // Gone (expired, or its checkout was cancelled, which removes the cart too): start a new cart with these items.
    if (e instanceof ShopifyError && /not_found|expired/.test(e.code ?? "")) return createCart(shop, shopName, kept, o);
    throw e;
  }
}

/** Add to this store's cart (creating it when there's none or Shopify no longer has it). */
export async function addToCart(
  existing: CartView | undefined,
  shop: string,
  shopName: string,
  variantId: string,
  quantity: number,
  o: Opts = {},
): Promise<CartView> {
  if (!existing) return createCart(shop, shopName, [{ variantId, quantity }], o);
  const items = existing.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity }));
  const same = items.find((i) => i.variantId === variantId);
  if (same) same.quantity += quantity;
  else items.push({ variantId, quantity });
  try {
    return (await setCartItems(shop, shopName, existing.id, items, o))!;
  } catch (e) {
    if (e instanceof ShopifyError && /not_found|expired/.test(e.code ?? "")) return createCart(shop, shopName, items, o);
    throw e;
  }
}

// ---------- Checkout ----------

function destination(b: Buyer) {
  return {
    first_name: b.firstName,
    last_name: b.lastName,
    street_address: b.address1,
    ...(b.address2 ? { extended_address: b.address2 } : {}),
    address_locality: b.city,
    address_region: b.region,
    postal_code: b.postalCode,
    address_country: shopifyConfig.country,
    ...(b.phone ? { phone_number: b.phone } : {}),
  };
}

/**
 * update_checkout replaces the whole checkout: anything left out is dropped (leaving out `groups` resets the shipping
 * choice to the store's default). So every update is rebuilt from the latest checkout plus the buyer's details.
 */
async function putCheckout(shop: string, raw: RawCheckout, buyer: Buyer, optionId: string | undefined, o: Opts) {
  const method = raw.fulfillment?.methods?.find((m) => m.type === "shipping");
  const group = method?.groups?.[0];
  const lineIds = (raw.line_items ?? []).map((l) => l.id);
  const body = {
    line_items: (raw.line_items ?? []).map((l) => ({ item: { id: l.item.id }, quantity: l.quantity })),
    buyer: { email: buyer.email, first_name: buyer.firstName, last_name: buyer.lastName },
    context: { ...ctx(), postal_code: buyer.postalCode },
    fulfillment: {
      methods: [
        {
          ...(method?.id ? { id: method.id } : {}),
          type: "shipping",
          line_item_ids: method?.line_item_ids?.length ? method.line_item_ids : lineIds,
          ...(method?.selected_destination_id ? { selected_destination_id: method.selected_destination_id } : {}),
          destinations: [
            { ...(method?.selected_destination_id ? { id: method.selected_destination_id } : {}), ...destination(buyer) },
          ],
          ...(group && optionId ? { groups: [{ id: group.id, selected_option_id: optionId }] } : {}),
        },
      ],
    },
  };
  return callTool<RawCheckout>(storeEndpoint(shop), "update_checkout", { id: raw.id, checkout: body }, o);
}

/**
 * Turn the store's cart into a checkout and, with the buyer's details, fill in contact and address so Shopify returns
 * real shipping options and totals. Prefers a prepaid option over Cash on Delivery (COD can make the store's payment
 * page COD-only).
 */
export async function startCheckout(
  shop: string,
  shopName: string,
  cartId: string,
  buyer: Buyer | undefined,
  o: Opts = {},
): Promise<CheckoutView> {
  let raw = await callTool<RawCheckout>(storeEndpoint(shop), "create_checkout", { checkout: { cart_id: cartId, line_items: [] } }, o);
  if (buyer) {
    raw = await putCheckout(shop, raw, buyer, undefined, o);
    const view = checkoutView(raw, shop, shopName, cartId);
    const chosen = view.shippingOptions.find((x) => x.id === view.selectedOptionId);
    const prepaid = view.shippingOptions.filter((x) => !x.cod).sort((a, b) => a.amount - b.amount)[0];
    if (chosen?.cod && prepaid) {
      raw = await putCheckout(shop, raw, buyer, prepaid.id, o);
      const fresh = checkoutView(raw, shop, shopName, cartId);
      if (fresh.selectedOptionId !== prepaid.id) return getCheckout(shop, shopName, raw.id, cartId, o);
      return fresh;
    }
  }
  return checkoutView(raw, shop, shopName, cartId);
}

export async function chooseShipping(
  shop: string,
  shopName: string,
  checkoutId: string,
  optionId: string,
  buyer: Buyer,
  cartId?: string,
  o: Opts = {},
) {
  const current = await callTool<RawCheckout>(storeEndpoint(shop), "get_checkout", { id: checkoutId }, o);
  let view = checkoutView(await putCheckout(shop, current, buyer, optionId, o), shop, shopName, cartId);
  // Seen on 2026-12-09: update_checkout's reply can still show the previous option while a fresh read shows the
  // new one. Read again when the reply doesn't match.
  if (view.selectedOptionId !== optionId) view = await getCheckout(shop, shopName, checkoutId, cartId, o);
  return view;
}

export async function getCheckout(shop: string, shopName: string, checkoutId: string, cartId?: string, o: Opts = {}) {
  return checkoutView(await callTool<RawCheckout>(storeEndpoint(shop), "get_checkout", { id: checkoutId }, o), shop, shopName, cartId);
}

/**
 * Cancel a checkout. Shopify removes the cart along with it (they share an id), so when the shopper only wants to go
 * back to their cart, pass `keep` and the same items go into a new cart, which is returned.
 */
export async function cancelCheckout(
  shop: string,
  shopName: string,
  checkoutId: string,
  keep: { variantId: string; quantity: number }[] = [],
  o: Opts = {},
): Promise<CartView | null> {
  await callTool(storeEndpoint(shop), "cancel_checkout", { id: checkoutId }, { ...o, idempotent: true }).catch((e) => {
    if (!(e instanceof ShopifyError)) throw e; // already cancelled or expired: fine
  });
  return keep.length ? createCart(shop, shopName, keep, o) : null;
}

// ---------- Store Q&A ----------

export async function askStore(shop: string, question: string, ids: string[] = [], conversationId?: string, o: Opts = {}) {
  const out = await callTool<{
    answer?: { plain?: string };
    links?: { type?: string; url?: string; title?: string }[];
    conversation?: { id: string };
  }>(
    storeEndpoint(shop),
    "ask_business",
    {
      ask: {
        query: question,
        ...(ids.length ? { ids: ids.slice(0, 10) } : {}),
        ...(conversationId ? { conversation: { id: conversationId } } : {}),
        context: ctx(),
      },
    },
    o,
  );
  return { answer: out.answer?.plain ?? "", links: out.links ?? [], conversationId: out.conversation?.id };
}

// ---------- Orders (needs read_global_api_orders) ----------

type RawOrder = {
  id: string;
  label?: string;
  permalink_url?: string;
  currency: string;
  totals?: RawTotal[];
  line_items?: { item?: { title?: string }; quantity?: { original?: number }; status?: string }[];
  fulfillment?: {
    events?: { type: string; occurred_at?: string; tracking_url?: string; tracking_number?: string; carrier?: string }[];
  };
  adjustments?: { type: string; status?: string }[];
};

export async function getOrder(shop: string, orderId: string, o: Opts = {}): Promise<OrderView> {
  const out = await callTool<{ order?: RawOrder } & RawOrder>(storeEndpoint(shop), "get_order", { id: orderId }, o);
  const r = out.order ?? out;
  const t = total(r.totals, "total");
  return {
    id: r.id,
    label: r.label,
    permalinkUrl: r.permalink_url,
    currency: r.currency,
    total: t === undefined ? undefined : toMajor(t, r.currency),
    lines: (r.line_items ?? []).map((l) => ({ title: l.item?.title ?? "", quantity: l.quantity?.original ?? 0, status: l.status })),
    events: (r.fulfillment?.events ?? []).map((e) => ({
      type: e.type,
      at: e.occurred_at,
      trackingUrl: e.tracking_url,
      trackingNumber: e.tracking_number,
      carrier: e.carrier,
    })),
    adjustments: r.adjustments ?? [],
  };
}
