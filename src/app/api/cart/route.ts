import { buyerIp } from "@/lib/buyer-ip";
import { fail, json } from "@/lib/http";
import { addToCart, getCart, setCartItems } from "@/lib/shopify/store";
import type { CartView } from "@/lib/types";

type Body =
  | { action: "add"; shop: string; shopName: string; cart?: CartView; variantId: string; quantity?: number }
  | { action: "set"; cart: CartView; items: { variantId: string; quantity: number }[] }
  | { action: "refresh"; cart: CartView };

/** Cart actions for one store. Returns {cart} (null when the cart was emptied). */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Body;
    const o = { buyerIp: await buyerIp(req) };
    switch (body.action) {
      case "add":
        return json({ cart: await addToCart(body.cart, body.shop, body.shopName, body.variantId, body.quantity ?? 1, o) });
      case "set":
        return json({ cart: await setCartItems(body.cart.shop, body.cart.shopName, body.cart.id, body.items, o) });
      case "refresh":
        return json({ cart: await getCart(body.cart.shop, body.cart.shopName, body.cart.id, o) });
    }
    return json({ error: "Unknown action" }, 400);
  } catch (e) {
    return fail(e);
  }
}
