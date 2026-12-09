import { buyerIp } from "@/lib/buyer-ip";
import { fail, json } from "@/lib/http";
import { shopifyConfig } from "@/lib/shopify/config";
import { getOrder } from "@/lib/shopify/store";

/** Order status. Off until Shopify grants our client read_global_api_orders (ORDERS_ENABLED=true). */
export async function POST(req: Request) {
  if (!shopifyConfig.ordersEnabled) return json({ disabled: true });
  try {
    const { shop, orderId } = (await req.json()) as { shop: string; orderId: string };
    return json({ order: await getOrder(shop, orderId, { buyerIp: await buyerIp(req) }) });
  } catch (e) {
    return fail(e);
  }
}
