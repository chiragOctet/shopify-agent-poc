import { createHmac, timingSafeEqual } from "node:crypto";

import { shopifyConfig } from "@/lib/shopify/config";

/**
 * Order webhooks (orders/create, orders/updated, orders/delete). Shopify has no self-serve subscription: the partner
 * manager registers this URL. Each delivery is the full current order, signed with HMAC-SHA256 over the raw body using
 * the Catalog client secret.
 *
 * This POC keeps no server storage, so it only verifies and logs. To push "your order shipped" into the chat, store
 * the payload (keyed by checkout_id / order id) and let the browser read it.
 */
export async function POST(req: Request) {
  const raw = await req.text();
  const secret = shopifyConfig.clientSecret;
  const given = req.headers.get("x-shopify-hmac-sha256") ?? "";
  if (!secret) return new Response("not configured", { status: 503 });
  const expected = createHmac("sha256", secret).update(raw, "utf8").digest("base64");
  const ok = given.length === expected.length && timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  if (!ok) return new Response("invalid signature", { status: 401 });

  let order: { id?: string; label?: string; checkout_id?: string } = {};
  try {
    const body = JSON.parse(raw);
    order = body.order ?? body;
  } catch {
    // Still 200: a retry would carry the same body.
  }
  console.info("[order-webhook]", {
    topic: req.headers.get("x-shopify-topic"),
    shop: req.headers.get("x-shopify-shop-domain"),
    webhookId: req.headers.get("x-shopify-webhook-id"),
    orderId: order.id,
    label: order.label,
    checkoutId: order.checkout_id,
  });
  return new Response("ok");
}
