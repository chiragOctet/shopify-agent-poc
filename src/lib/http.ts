import { ShopifyError } from "./shopify/mcp";

export const json = (data: unknown, status = 200) => Response.json(data, { status });

/** Route errors as {error, code}: Shopify's message is safe to show the shopper; anything else is logged. */
export function fail(e: unknown) {
  if (e instanceof ShopifyError) return json({ error: e.message, code: e.code }, 502);
  console.error(e);
  return json({ error: "Something went wrong" }, 500);
}
