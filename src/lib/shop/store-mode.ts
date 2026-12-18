import { callTool, ShopifyError, storeEndpoint } from "../shopify/mcp";
import { shopifyConfig } from "../shopify/config";
import type { CheckoutMode, ProductCard } from "../types";

/*
 * Can a store's checkout be paid inside the app? A store whose checkout has an add-on that needs the buyer
 * (extension_interaction_required) or that only takes payment on its own page (redirect_to_checkout_required) always
 * sends the buyer to its own checkout, whatever app is asking (seen 2026-12-18: True Classic, Fashion Nova).
 *
 * Check: a one-item cart and checkout at the store with no buyer details, read, then cancelled. Results are kept
 * per store in memory (one serverless instance) and also learned from real checkouts. Per store, not per product:
 * a store's checkout add-ons usually apply to every order, but can depend on the cart, so it's a hint, not a promise.
 */

const TTL_MS = 24 * 60 * 60 * 1000;
const STORE_PAGE = new Set(["extension_interaction_required", "redirect_to_checkout_required"]);

const known = new Map<string, { mode: CheckoutMode; at: number }>();
const pending = new Map<string, Promise<CheckoutMode | undefined>>();

/** Remember what a real checkout showed. */
export function recordCheckoutMode(shop: string, messages: { code: string }[], payableInApp: boolean) {
  if (messages.some((m) => STORE_PAGE.has(m.code))) known.set(shop, { mode: "store_page", at: Date.now() });
  else if (payableInApp) known.set(shop, { mode: "in_app", at: Date.now() });
}

export function cachedMode(shop: string): CheckoutMode | undefined {
  const k = known.get(shop);
  return k && Date.now() - k.at < TTL_MS ? k.mode : undefined;
}

type Probe = {
  id: string;
  messages?: { code: string }[];
  payment_handlers?: Record<string, unknown>;
  ucp?: { payment_handlers?: Record<string, unknown> };
};

async function probe(shop: string, variantId: string, buyerIp?: string): Promise<CheckoutMode | undefined> {
  const o = { buyerIp };
  let cartId: string | undefined;
  let checkoutId: string | undefined;
  try {
    const cart = await callTool<{ id: string }>(
      storeEndpoint(shop),
      "create_cart",
      { cart: { line_items: [{ item: { id: variantId }, quantity: 1 }], context: { address_country: shopifyConfig.country } } },
      o,
    );
    cartId = cart.id;
    const c = await callTool<Probe>(storeEndpoint(shop), "create_checkout", { checkout: { cart_id: cart.id, line_items: [] } }, { ...o, keepUcp: true });
    checkoutId = c.id;
    if ((c.messages ?? []).some((m) => STORE_PAGE.has(m.code))) return "store_page";
    const handlers = c.ucp?.payment_handlers ?? c.payment_handlers ?? {};
    // No Shop Pay handler (e.g. Indian stores publish none): only the store's page can take payment.
    return "dev.shopify.shop_pay" in handlers ? "in_app" : "store_page";
  } catch (e) {
    if (!(e instanceof ShopifyError)) console.error("[store-mode]", shop, (e as Error).message);
    return undefined; // out of stock, store down…: unknown, try again another time
  } finally {
    // Cancelling the checkout removes its cart too (they share an id); cancel the cart if no checkout was made.
    const id = checkoutId ?? cartId;
    if (id)
      await callTool(storeEndpoint(shop), checkoutId ? "cancel_checkout" : "cancel_cart", { id }, { ...o, idempotent: true }).catch(
        () => undefined,
      );
  }
}

/** The mode for each store in `cards` (one check per store), waiting at most `budgetMs` for checks not yet known. */
export async function checkoutModes(cards: ProductCard[], buyerIp?: string, budgetMs = 3000): Promise<Record<string, CheckoutMode>> {
  const out: Record<string, CheckoutMode> = {};
  const toCheck = new Map<string, string>(); // shop → a variant to try
  for (const c of cards) {
    const m = cachedMode(c.shop);
    if (m) out[c.shop] = m;
    else if (c.variantId && !toCheck.has(c.shop)) toCheck.set(c.shop, c.variantId);
  }
  const runs = [...toCheck].map(([shop, variantId]) => {
    let p = pending.get(shop);
    if (!p) {
      p = probe(shop, variantId, buyerIp).then((mode) => {
        if (mode) known.set(shop, { mode, at: Date.now() });
        pending.delete(shop);
        return mode;
      });
      pending.set(shop, p);
    }
    return p.then((mode) => {
      if (mode) out[shop] = mode;
    });
  });
  // Checks that take longer keep running and are cached for next time.
  await Promise.race([Promise.all(runs), new Promise((r) => setTimeout(r, budgetMs))]);
  return out;
}

export async function withCheckoutModes(cards: ProductCard[], buyerIp?: string, budgetMs?: number) {
  const modes = await checkoutModes(cards, buyerIp, budgetMs);
  return cards.map((c) => (modes[c.shop] ? { ...c, checkoutMode: modes[c.shop] } : c));
}
