import { tool } from "ai";
import { z } from "zod";

import { getProduct, searchProducts } from "../shopify/catalog";
import { shopifyConfig } from "../shopify/config";
import { ShopifyError } from "../shopify/mcp";
import { addToCart, askStore, chooseShipping, getCheckout, getOrder, setCartItems, startCheckout } from "../shopify/store";
import type { CartView, CheckoutView, ProductCard, ShopState } from "../types";

/**
 * The agent's tools. Each request carries the browser's ShopState (carts, checkouts, saved address); tools change a
 * copy of it so later calls in the same turn see the change, and return {cart} / {checkout} for the browser to save.
 * The UI renders the full output; the model sees a slimmer version (no checkout links, no image URLs).
 */
export function buildTools(state: ShopState, buyerIp?: string) {
  const o = { buyerIp };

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
        "Search products from Shopify stores that deliver to India. Use short shopping queries (e.g. 'linen shirt men', " +
        "'pour over coffee kit'). For a specific brand, put the brand name in the query (e.g. 'Urbano white cotton " +
        "shirt'). Prices are in INR. Results are shown to the shopper as cards.",
      inputSchema: z.object({
        query: z.string().describe("What to look for, in shopping words"),
        min_price: z.number().optional().describe("INR"),
        max_price: z.number().optional().describe("INR"),
        indian_brands_only: z.boolean().optional().describe("Only stores shipping from India"),
      }),
      execute: ({ query, min_price, max_price, indian_brands_only }) =>
        guard(async () => ({
          query,
          products: await searchProducts(query, {
            minPrice: min_price,
            maxPrice: max_price,
            localOnly: indian_brands_only,
            buyerIp,
            limit: 8,
          }),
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
        "own assistant. Pass product/variant ids to ground the answer. Shipping cost and COD availability are more " +
        "reliable from a checkout than from this.",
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
        "Turn a store's cart into a checkout. With the shopper's saved delivery address it returns real shipping " +
        "options, tax and the final total, and shows a 'Pay on store' button. Payment always happens on the store's own " +
        "checkout page (UPI, cards, COD as the store offers). If no address is saved, the UI asks for one.",
      inputSchema: z.object({ shop: z.string() }),
      execute: ({ shop }) =>
        serial(shop, () => guard(async () => {
          const cart = state.carts[shop];
          if (!cart) return { error: "There's no cart for that store" };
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
      description: "Pick a shipping option on a store's checkout (e.g. switch to Cash on Delivery or back to prepaid).",
      inputSchema: z.object({ shop: z.string(), option_id: z.string() }),
      execute: ({ shop, option_id }) =>
        serial(shop, () => guard(async () => {
          const c = state.checkouts[shop];
          if (!c) return { error: "Start the checkout first" };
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
          const checkout = await getCheckout(shop, c.shopName, c.id, c.cartId, o);
          state.checkouts[shop] = checkout;
          return { checkout };
        }),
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
