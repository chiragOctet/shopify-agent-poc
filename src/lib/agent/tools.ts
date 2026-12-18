import { tool } from "ai";
import { z } from "zod";

import { market } from "../market";
import { chooseShopShipping, completeShopCheckout, getShopCheckout, startShopCheckout } from "../shop/checkout";
import type { Signals } from "../shop/mcp";
import { withCheckoutModes } from "../shop/store-mode";
import { getProduct, searchProducts } from "../shopify/catalog";
import { comparePrices, deliveredPrices } from "../shopify/compare";
import { shopifyConfig } from "../shopify/config";
import { ShopifyError } from "../shopify/mcp";
import { addToCart, askStore, chooseShipping, getCheckout, getOrder, setCartItems, startCheckout } from "../shopify/store";
import type { CartView, CheckoutView, DeliveredPrice, PriceComparison, ProductCard, ShopState } from "../types";

/**
 * The agent's tools. Each request carries the browser's ShopState (carts, checkouts, saved address); tools change a
 * copy of it so later calls in the same turn see the change, and return {cart} / {checkout} for the browser to save.
 * The UI renders the full output; the model sees a slimmer version (no checkout links, no image URLs).
 */
/**
 * `shopperText` is the shopper's latest message: pay_checkout acts only on a message that asks to pay.
 */
export function buildTools(state: ShopState, buyerIp?: string, shop_?: { token: string; signals: Signals }, shopperText = "") {
  const o = { buyerIp };
  const shopToken = shop_?.token; // the buyer's Shop sign-in, when they're signed in
  const paid = new Set<string>(); // stores paid in this turn: one payment per checkout, even if the model repeats
  const PAY_INTENT = /\b(pay|buy|purchase|place|complete|confirm|checkout|check out|order)\b/i;

  const guard = async <T>(fn: () => Promise<T>): Promise<T | { error: string; code?: string }> => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof ShopifyError) return { error: e.message, code: e.code };
      throw e;
    }
  };

  // The model often calls tools in parallel (e.g. add size M and size L at once). Changes to one store's cart or
  // checkout must run one after another, or each call starts from the same old cart and the last one wins.
  const queues = new Map<string, Promise<unknown>>();
  const serial = <T,>(shop: string, fn: () => Promise<T>): Promise<T> => {
    const run = (queues.get(shop) ?? Promise.resolve()).catch(() => undefined).then(fn);
    queues.set(shop, run);
    return run;
  };

  const cardForModel = (p: ProductCard) => ({
    product_id: p.id,
    variant_id: p.variantId,
    title: p.title,
    variant: p.variantTitle,
    brand: p.brand,
    shop: p.shop,
    price: p.price,
    from_price: p.priceFrom || undefined,
    list_price: p.listPrice,
    rating: p.rating,
    // true: checkout can be paid in the app with Shop Pay; false: the store needs its own checkout page.
    pay_in_app: p.checkoutMode ? p.checkoutMode === "in_app" : undefined,
  });
  const cartForModel = (c: CartView) => ({
    shop: c.shop,
    store: c.shopName,
    items: c.lines.map((l) => ({ variant_id: l.variantId, title: l.title, variant: l.variant, quantity: l.quantity, price: l.price })),
    subtotal: c.subtotal,
  });
  const checkoutForModel = (c: CheckoutView) => ({
    shop: c.shop,
    store: c.shopName,
    status: c.status,
    has_address: c.hasAddress,
    subtotal: c.subtotal,
    shipping: c.shipping,
    tax: c.tax,
    total: c.total,
    shipping_options: c.shippingOptions.map((s) => ({ ...s, selected: s.id === c.selectedOptionId })),
    blocking: c.messages.map((m) => `${m.code} (${m.severity})`),
    pay_button_shown: !!c.continueUrl,
    order: c.order ? { id: c.order.id, label: c.order.label } : undefined,
    with_shop: c.via === "shop" || undefined,
    delivering_to: c.via === "shop" ? c.addresses?.find((a) => a.id === c.addressId)?.label : undefined,
    // The buyer's Shop Pay options (ids for pay_checkout) and Shop's summary, which the card shows word for word.
    shop_pay_options: c.via === "shop" ? (c.instruments ?? []).map((i) => ({ instrument_id: i.id, label: i.label })) : undefined,
    summary: c.via === "shop" ? c.summary : undefined,
    // Why it can't be paid in the app, in words the agent should pass on.
    in_app_payment: c.messages.some((m) => m.code === "checkout_completion_ineligible")
      ? "not available: Shopify hasn't approved this app to take payment yet; the shopper must use the Finish on store button"
      : c.messages.some((m) => m.code === "extension_interaction_required" || m.code === "redirect_to_checkout_required")
        ? "not available: this store needs its own checkout page; the shopper must use the Finish on store button"
        : undefined,
  });
  // The slim view for the model; errors pass through as they are.
  const slim =
    <T,>(fn: (v: T) => unknown) =>
    ({ output }: { output: unknown }) => ({
      type: "json" as const,
      value: JSON.parse(JSON.stringify(output && typeof output === "object" && "error" in output ? output : fn(output as T))),
    });

  const shopName = (shop: string) => state.carts[shop]?.shopName ?? state.checkouts[shop]?.shopName ?? shop;

  return {
    search_products: tool({
      description:
        `Search products from Shopify stores that deliver to ${market.name}. Use short shopping queries (e.g. 'linen ` +
        "shirt men', 'pour over coffee kit'). For a specific brand, put the brand name in the query (e.g. 'Taylor " +
        `Stitch linen shirt'). Prices are in ${market.currency}. Results are shown to the shopper as cards.`,
      inputSchema: z.object({
        query: z.string().describe("What to look for, in shopping words"),
        min_price: z.number().optional().describe(market.currency),
        max_price: z.number().optional().describe(market.currency),
        local_only: z.boolean().optional().describe(`Only stores shipping from ${market.name} (${market.localFilterLabel})`),
      }),
      execute: ({ query, min_price, max_price, local_only }) =>
        guard(async () => ({
          query,
          products: await withCheckoutModes(await searchProducts(query, {
            minPrice: min_price,
            maxPrice: max_price,
            localOnly: local_only,
            buyerIp,
            limit: 8,
          }), buyerIp),
        })),
      toModelOutput: slim((v: { query: string; products: ProductCard[] }) => ({
        query: v.query,
        products: v.products.map(cardForModel),
      })),
    }),

    product_details: tool({
      description:
        "Full details of one product: options (size, colour…), which are in stock, description, highlights. " +
        "Pass `selected` to get the variant for chosen options (its variant_id is what goes in the cart).",
      inputSchema: z.object({
        product_id: z.string(),
        selected: z.record(z.string(), z.string()).optional().describe('e.g. {"Size": "M", "Color": "Blue"}'),
      }),
      execute: ({ product_id, selected }) =>
        guard(async () => {
          const product = await getProduct(product_id, selected ?? {}, buyerIp);
          return product ? { product } : { error: "This product is no longer available" };
        }),
      toModelOutput: slim((v: { product: NonNullable<Awaited<ReturnType<typeof getProduct>>> }) => ({
        ...cardForModel(v.product),
        in_stock: v.product.inStock,
        options: v.product.options,
        selected: v.product.selected,
        description: v.product.description.slice(0, 1200),
        highlights: v.product.highlights,
      })),
    }),

    compare_prices: tool({
      description:
        "Find the same product at other Shopify stores and compare prices for the shopper's chosen options " +
        "(size, colour). Use when the shopper asks if it's cheaper elsewhere, or before recommending where to buy " +
        "something pricey. With include_delivery and a saved address, it also gets each store's total with shipping " +
        "and tax (slower). The comparison is shown to the shopper as a list.",
      inputSchema: z.object({
        product_id: z.string(),
        selected: z.record(z.string(), z.string()).optional().describe('e.g. {"Size": "M"}'),
        include_delivery: z.boolean().optional().describe("Also get totals with shipping for the saved address"),
      }),
      execute: ({ product_id, selected, include_delivery }) =>
        guard(async () => {
          const comparison = await comparePrices(product_id, selected ?? {}, buyerIp);
          if (!comparison) return { error: "This product is no longer available" };
          let delivered: DeliveredPrice[] | undefined;
          if (include_delivery && state.buyer) {
            const buyable = comparison.offers.filter((x) => x.inStock && x.sameSize && x.variantId);
            delivered = await deliveredPrices(
              buyable.map((x) => ({ shop: x.shop, shopName: x.brand, variantId: x.variantId! })),
              state.buyer,
              buyerIp,
            );
          }
          return { comparison, delivered, needsAddress: !!include_delivery && !state.buyer };
        }),
      toModelOutput: slim((v: { comparison: PriceComparison; delivered?: DeliveredPrice[]; needsAddress: boolean }) => ({
        offers: v.comparison.offers.map((x) => {
          const d = v.delivered?.find((p) => p.shop === x.shop);
          return {
            ...cardForModel(x),
            opened_by_shopper: x.current || undefined,
            in_stock: x.inStock,
            same_size: x.sameSize,
            note: x.note,
            delivered_total: d?.total,
            shipping: d?.shipping,
            cod_only: d?.cod || undefined,
          };
        }),
        other_stores_found: v.comparison.offers.length - 1,
        currency: v.comparison.currency,
        left_out_other_currency: v.comparison.otherCurrency || undefined,
        needs_address: v.needsAddress || undefined,
      })),
    }),

    add_to_cart: tool({
      description:
        "Add a product variant to the shopper's cart at that store. Each store has its own cart. If the product has " +
        "options (size, colour) and the shopper hasn't chosen, ask first or call product_details with `selected`.",
      inputSchema: z.object({
        variant_id: z.string().describe("gid://shopify/ProductVariant/..."),
        shop: z.string().describe("Store domain from the product"),
        store_name: z.string().describe("Brand/store name from the product"),
        quantity: z.number().int().min(1).default(1),
      }),
      execute: ({ variant_id, shop, store_name, quantity }) =>
        serial(shop, () => guard(async () => {
          const cart = await addToCart(state.carts[shop], shop, state.carts[shop]?.shopName ?? store_name, variant_id, quantity, o);
          state.carts[shop] = cart;
          delete state.checkouts[shop]; // the cart changed, so any checkout for it is stale
          return { cart };
        })),
      toModelOutput: slim((v: { cart: CartView }) => cartForModel(v.cart)),
    }),

    update_cart_item: tool({
      description: "Change the quantity of an item in a store's cart. Quantity 0 removes it.",
      inputSchema: z.object({
        shop: z.string(),
        variant_id: z.string(),
        quantity: z.number().int().min(0),
      }),
      execute: ({ shop, variant_id, quantity }) =>
        serial(shop, () => guard(async () => {
          const cart = state.carts[shop];
          if (!cart) return { error: "There's no cart for that store" };
          const items = cart.lines.map((l) => ({ variantId: l.variantId, quantity: l.variantId === variant_id ? quantity : l.quantity }));
          const next = await setCartItems(shop, cart.shopName, cart.id, items, o);
          delete state.checkouts[shop];
          if (!next) {
            delete state.carts[shop];
            return { cart: null, removedShop: shop };
          }
          state.carts[shop] = next;
          return { cart: next };
        })),
      toModelOutput: slim((v: { cart: CartView | null }) => (v.cart ? cartForModel(v.cart) : { cart: "empty, removed" })),
    }),

    view_cart: tool({
      description: "What's in the shopper's carts (one per store), with subtotals.",
      inputSchema: z.object({}),
      execute: async () => ({ carts: Object.values(state.carts) }),
      toModelOutput: slim((v: { carts: CartView[] }) => ({ carts: v.carts.map(cartForModel) })),
    }),

    ask_store: tool({
      description:
        "Ask a store a question about its policies, returns, shipping, care, or what it sells. Answered by the store's " +
        "own assistant. Pass product/variant ids to ground the answer. Shipping cost is more reliable from a checkout " +
        "than from this.",
      inputSchema: z.object({
        shop: z.string(),
        question: z.string(),
        ids: z.array(z.string()).optional().describe("Product or variant GIDs from this store"),
      }),
      execute: ({ shop, question, ids }) =>
        guard(async () => {
          const r = await askStore(shop, question, (ids ?? []).filter((i) => !i.startsWith("gid://shopify/p/")), undefined, o);
          return { shop, store: shopName(shop), answer: r.answer, links: r.links };
        }),
    }),

    start_checkout: tool({
      description:
        "Turn a store's cart into a checkout, shown to the shopper as a checkout card with shipping options, tax and the " +
        "total. Signed in with Shop: it delivers to their saved Shop address, and they choose a Shop Pay option and " +
        "press Pay in the card themselves. Otherwise: it uses the address saved in this browser (the card asks for one " +
        `if none) and the shopper pays on the store's own checkout (${market.payMethods}). You never pay.`,
      inputSchema: z.object({ shop: z.string() }),
      execute: ({ shop }) =>
        serial(shop, () => guard(async () => {
          const cart = state.carts[shop];
          if (!cart) return { error: "There's no cart for that store" };
          if (shop_ && shopToken) {
            const checkout = await startShopCheckout(shopToken, cart, undefined, shop_.signals);
            state.checkouts[shop] = checkout;
            return { checkout, needsAddress: !checkout.addressId };
          }
          const checkout = await startCheckout(shop, cart.shopName, cart.id, state.buyer, o);
          state.checkouts[shop] = checkout;
          return { checkout, needsAddress: !state.buyer };
        })),
      toModelOutput: slim((v: { checkout: CheckoutView; needsAddress: boolean }) => ({
        ...checkoutForModel(v.checkout),
        needs_address: v.needsAddress,
      })),
    }),

    choose_shipping: tool({
      description: market.hasCod
        ? "Pick a shipping option on a store's checkout (e.g. switch to Cash on Delivery or back to prepaid)."
        : "Pick a shipping option on a store's checkout (e.g. express instead of standard).",
      inputSchema: z.object({ shop: z.string(), option_id: z.string() }),
      execute: ({ shop, option_id }) =>
        serial(shop, () => guard(async () => {
          const c = state.checkouts[shop];
          if (!c) return { error: "Start the checkout first" };
          if (c.via === "shop") {
            if (!shopToken) return { error: "The shopper's Shop sign-in expired; ask them to sign in again" };
            const checkout = { ...(await chooseShopShipping(shopToken, c, option_id, shop_!.signals)), addresses: c.addresses };
            state.checkouts[shop] = checkout;
            return { checkout };
          }
          if (!state.buyer) return { error: "The shopper needs to add a delivery address first" };
          const checkout = await chooseShipping(shop, c.shopName, c.id, option_id, state.buyer, c.cartId, o);
          state.checkouts[shop] = checkout;
          return { checkout };
        })),
      toModelOutput: slim((v: { checkout: CheckoutView }) => checkoutForModel(v.checkout)),
    }),

    checkout_status: tool({
      description:
        "Check whether the shopper finished paying on the store's page: status 'completed' with an order means it's placed.",
      inputSchema: z.object({ shop: z.string() }),
      execute: ({ shop }) =>
        guard(async () => {
          const c = state.checkouts[shop];
          if (!c) return { error: "No checkout for that store" };
          if (c.via === "shop") {
            if (!shopToken) return { error: "The shopper's Shop sign-in expired; ask them to sign in again" };
            const checkout = { ...(await getShopCheckout(shopToken, shop, c.shopName, c.id)), addresses: c.addresses };
            state.checkouts[shop] = checkout;
            return { checkout };
          }
          const checkout = await getCheckout(shop, c.shopName, c.id, c.cartId, o);
          state.checkouts[shop] = checkout;
          return { checkout };
        }),
      toModelOutput: slim((v: { checkout: CheckoutView }) => checkoutForModel(v.checkout)),
    }),

    pay_checkout: tool({
      description:
        "Pay a store's checkout with one of the shopper's Shop Pay options, when they ask you to in their latest message. " +
        "Only for checkouts with Shop that are ready_for_complete, after the checkout card has shown Shop's summary " +
        "(total, items, address). The shopper must name the payment option (e.g. 'pay with my Visa ending 1314'); if " +
        "there's more than one and they didn't say which, ask. Never choose one for them, never call this twice for " +
        "the same checkout, and never call it unless they asked to pay in this message.",
      inputSchema: z.object({
        shop: z.string(),
        instrument_id: z.string().describe("instrument_id from the checkout's shop_pay_options that the shopper named"),
        total_seen: z.number().describe("The total the shopper saw in the summary; payment is refused if it changed"),
      }),
      execute: ({ shop, instrument_id, total_seen }) =>
        serial(shop, () => guard(async () => {
          const c = state.checkouts[shop];
          if (!c || c.via !== "shop") return { error: "There's no checkout with Shop for that store" };
          if (!shopToken) return { error: "The shopper isn't signed in with Shop" };
          if (c.status === "completed") return { error: "This checkout is already paid", checkout: c };
          if (paid.has(shop)) return { error: "Payment for this checkout was already sent in this turn" };
          if (!PAY_INTENT.test(shopperText)) return { error: "The shopper hasn't asked to pay in their latest message. Ask them to confirm." };
          if (!c.summary || c.status !== "ready_for_complete")
            return { error: "This checkout isn't ready to pay in the app; the shopper can use the Finish on store button." };
          if (!(c.instruments ?? []).some((i) => i.id === instrument_id))
            return { error: "That payment option isn't offered on this checkout; ask the shopper to pick one of the listed ones." };
          if (Math.abs(total_seen - c.total) > 0.005)
            return { error: `The total is now ${c.total}, not ${total_seen}. Show the shopper the new total and ask again.` };
          // Fresh read: the total must still be what the shopper confirmed.
          const fresh = await getShopCheckout(shopToken, shop, c.shopName, c.id);
          if (Math.abs(fresh.total - c.total) > 0.005) {
            state.checkouts[shop] = { ...fresh, addresses: c.addresses };
            return { error: `The total changed to ${fresh.total}. Show the shopper the new total and ask again.`, checkout: state.checkouts[shop] };
          }
          paid.add(shop);
          const checkout = { ...(await completeShopCheckout(shopToken, fresh, instrument_id, shop_!.signals)), addresses: c.addresses };
          state.checkouts[shop] = checkout;
          return { checkout };
        })),
      toModelOutput: slim((v: { checkout: CheckoutView }) => checkoutForModel(v.checkout)),
    }),

    order_status: tool({
      description: "Delivery status of an order placed through this app (shipped, out for delivery, delivered, refunds).",
      inputSchema: z.object({ shop: z.string() }),
      execute: ({ shop }) =>
        guard(async () => {
          const c = state.checkouts[shop];
          if (!c?.order) return { error: "No order from this app for that store yet" };
          if (!shopifyConfig.ordersEnabled)
            return {
              error: "Order tracking isn't switched on yet (waiting for Shopify to grant order access).",
              permalinkUrl: c.order.permalinkUrl,
            };
          return { order: await getOrder(shop, c.order.id, o) };
        }),
    }),
  };
}
