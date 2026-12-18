import { market } from "../market";

// Server-only settings. Defaults match what was tested against Shopify on 2026-12-09.
export const shopifyConfig = {
  catalogUrl: process.env.SHOPIFY_CATALOG_URL ?? "https://catalog.shopify.com/api/ucp/mcp",
  // Shopify fetches this on every call, so it must be public. Swap for our own profile before going live.
  profileUrl:
    process.env.SHOPIFY_UCP_PROFILE_URL ??
    "https://shopify.dev/ucp/agent-profiles/examples/2026-08-25/valid-with-capabilities.json",
  clientId: process.env.SHOPIFY_CLIENT_ID,
  clientSecret: process.env.SHOPIFY_CLIENT_SECRET,
  country: market.country,
  currency: process.env.SHOPIFY_CURRENCY ?? market.currency,
  // get_order needs the read_global_api_orders scope, which Shopify grants per agent. Off until it's granted.
  ordersEnabled: process.env.ORDERS_ENABLED === "true",
};

export const agentModel = process.env.AGENT_MODEL ?? "gpt-4.1-mini";
