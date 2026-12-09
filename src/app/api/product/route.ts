import { buyerIp } from "@/lib/buyer-ip";
import { fail, json } from "@/lib/http";
import { getProduct } from "@/lib/shopify/catalog";

/** Product page: {id, selected?: {Size: "M"}} → the chosen variant's price, stock and options. */
export async function POST(req: Request) {
  try {
    const { id, selected } = (await req.json()) as { id: string; selected?: Record<string, string> };
    const product = await getProduct(id, selected ?? {}, await buyerIp(req));
    return product ? json({ product }) : json({ error: "This product is no longer available" }, 404);
  } catch (e) {
    return fail(e);
  }
}
