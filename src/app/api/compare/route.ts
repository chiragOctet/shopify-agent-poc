import { buyerIp } from "@/lib/buyer-ip";
import { fail, json } from "@/lib/http";
import { comparePrices, deliveredPrices } from "@/lib/shopify/compare";
import type { Buyer } from "@/lib/types";

export const maxDuration = 60;

type Body =
  | { action?: "compare"; id: string; selected?: Record<string, string> }
  | { action: "delivered"; offers: { shop: string; shopName: string; variantId: string }[]; buyer?: Buyer };

/**
 * Price comparison for the product window.
 *   {id, selected?}                      → {comparison}: the same product at other stores, cheapest first
 *   {action: "delivered", offers, buyer} → {prices}: each store's total with shipping and tax for that address
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Body;
    const ip = await buyerIp(req);
    if (body.action === "delivered") {
      if (!body.buyer) return json({ error: "Add a delivery address first" }, 400);
      if (!body.offers?.length) return json({ prices: [] });
      return json({ prices: await deliveredPrices(body.offers, body.buyer, ip) });
    }
    const comparison = await comparePrices(body.id, body.selected ?? {}, ip);
    return comparison ? json({ comparison }) : json({ error: "This product is no longer available" }, 404);
  } catch (e) {
    return fail(e);
  }
}
