import { buyerIp } from "@/lib/buyer-ip";
import { fail, json } from "@/lib/http";
import { cancelCheckout, chooseShipping, getCheckout, startCheckout } from "@/lib/shopify/store";
import type { Buyer, CartView, CheckoutView } from "@/lib/types";

type Body =
  | { action: "start"; cart: CartView; buyer?: Buyer }
  | { action: "shipping"; checkout: CheckoutView; optionId: string; buyer: Buyer }
  | { action: "status"; checkout: CheckoutView }
  | { action: "cancel"; checkout: CheckoutView; keepCart?: boolean };

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Body;
    const o = { buyerIp: await buyerIp(req) };
    switch (body.action) {
      case "start":
        return json({ checkout: await startCheckout(body.cart.shop, body.cart.shopName, body.cart.id, body.buyer, o) });
      case "shipping": {
        const c = body.checkout;
        return json({ checkout: await chooseShipping(c.shop, c.shopName, c.id, body.optionId, body.buyer, c.cartId, o) });
      }
      case "status": {
        const c = body.checkout;
        return json({ checkout: await getCheckout(c.shop, c.shopName, c.id, c.cartId, o) });
      }
      case "cancel": {
        const c = body.checkout;
        const keep = body.keepCart ? c.lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })) : [];
        return json({ cart: await cancelCheckout(c.shop, c.shopName, c.id, keep, o) });
      }
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return fail(e);
  }
}
