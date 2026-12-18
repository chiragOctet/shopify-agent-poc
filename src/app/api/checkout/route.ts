import { buyerIp } from "@/lib/buyer-ip";
import { fail, json } from "@/lib/http";
import { changeShopAddress, chooseShopShipping, completeShopCheckout, getShopCheckout, startShopCheckout } from "@/lib/shop/checkout";
import { shopToken } from "@/lib/shop/session";
import { cancelCheckout, chooseShipping, getCheckout, startCheckout } from "@/lib/shopify/store";
import type { Buyer, CartView, CheckoutView } from "@/lib/types";

export const maxDuration = 60;

type Body =
  | { action: "start"; cart: CartView; buyer?: Buyer; via?: "shop"; addressId?: string }
  | { action: "shipping"; checkout: CheckoutView; optionId: string; buyer?: Buyer }
  | { action: "address"; checkout: CheckoutView; addressId: string }
  | { action: "status"; checkout: CheckoutView }
  | { action: "pay"; checkout: CheckoutView; instrumentId: string }
  | { action: "cancel"; checkout: CheckoutView; keepCart?: boolean };

/**
 * Checkout. Two kinds:
 *   guest (default): the store's own UCP endpoint with our token; the buyer pays on the store's page.
 *   via "shop": Shop MCP with the buyer's Shop sign-in; saved Shop address, and Shop Pay in the app once Shop
 *               approves this client (until then the store's page, filled in).
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Body;
    const ip = await buyerIp(req);
    const o = { buyerIp: ip };
    const signals = { buyerIp: ip, userAgent: req.headers.get("user-agent") ?? undefined };
    const viaShop = body.action === "start" ? body.via === "shop" : body.checkout.via === "shop";
    const token = viaShop ? await shopToken() : null;
    if (viaShop && !token) return json({ error: "Your Shop sign-in expired. Sign in with Shop again.", code: "sign_in_required" }, 401);

    switch (body.action) {
      case "start":
        if (token) return json({ checkout: await startShopCheckout(token, body.cart, body.addressId, signals) });
        return json({ checkout: await startCheckout(body.cart.shop, body.cart.shopName, body.cart.id, body.buyer, o) });
      case "shipping": {
        const c = body.checkout;
        if (token) return json({ checkout: await chooseShopShipping(token, c, body.optionId, signals) });
        if (!body.buyer) return json({ error: "Add a delivery address first" }, 400);
        return json({ checkout: await chooseShipping(c.shop, c.shopName, c.id, body.optionId, body.buyer, c.cartId, o) });
      }
      case "address":
        if (!token) return json({ error: "Only for checkouts with Shop" }, 400);
        return json({ checkout: await changeShopAddress(token, body.checkout, body.addressId, signals) });
      case "status": {
        const c = body.checkout;
        if (token) return json({ checkout: await getShopCheckout(token, c.shop, c.shopName, c.id) });
        return json({ checkout: await getCheckout(c.shop, c.shopName, c.id, c.cartId, o) });
      }
      case "pay":
        if (!token) return json({ error: "Sign in with Shop to pay here" }, 400);
        return json({ checkout: await completeShopCheckout(token, body.checkout, body.instrumentId, signals) });
      case "cancel": {
        const c = body.checkout;
        // Shop MCP has no cancel: its checkout simply expires (6 hours), and the store cart was never touched.
        if (c.via === "shop") return json({ cart: undefined });
        const keep = body.keepCart ? c.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })) : [];
        return json({ cart: await cancelCheckout(c.shop, c.shopName, c.id, keep, o) });
      }
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return fail(e);
  }
}
