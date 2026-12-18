import { json } from "@/lib/http";
import { shopAccount } from "@/lib/shop/checkout";
import { shopSignInConfigured } from "@/lib/shop/oauth";
import { clearSession, readSession, shopToken } from "@/lib/shop/session";
import { ShopifyError } from "@/lib/shopify/mcp";
import type { ShopAccount } from "@/lib/types";

const signedOut = (): ShopAccount => ({ signedIn: false, available: shopSignInConfigured(), addresses: [], payment: [] });

/** The signed-in buyer's Shop account (name, saved addresses, Shop Pay options), or signed out. */
export async function GET() {
  const token = await shopToken();
  if (!token) return json(signedOut());
  try {
    return json(await shopAccount(token, (await readSession())?.name));
  } catch (e) {
    if (e instanceof ShopifyError && (e.code === "sign_in_required" || e.code === "insufficient_scope")) {
      await clearSession();
      return json(signedOut());
    }
    console.error("[shop] get_account failed:", (e as Error).message);
    return json({ ...signedOut(), signedIn: true, error: (e as Error).message });
  }
}
