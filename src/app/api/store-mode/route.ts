import { buyerIp } from "@/lib/buyer-ip";
import { fail, json } from "@/lib/http";
import { checkoutModes } from "@/lib/shop/store-mode";
import type { ProductCard } from "@/lib/types";

export const maxDuration = 30;

/** {products: [{shop, variantId}]} → {modes: {shop: "in_app" | "store_page"}} for the badges on product cards. */
export async function POST(req: Request) {
  try {
    const { products } = (await req.json()) as { products: Pick<ProductCard, "shop" | "variantId">[] };
    const cards = (products ?? []).slice(0, 24) as ProductCard[];
    return json({ modes: await checkoutModes(cards, await buyerIp(req), 12_000) });
  } catch (e) {
    return fail(e);
  }
}
