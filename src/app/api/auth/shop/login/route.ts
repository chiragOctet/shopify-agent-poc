import { authorizeUrl, newPkce, shopSignInConfigured } from "@/lib/shop/oauth";
import { savePending } from "@/lib/shop/session";

/** Start "Sign in with Shop": remember PKCE + state in a short-lived encrypted cookie, then go to Shop. */
export async function GET(req: Request) {
  if (!shopSignInConfigured()) return Response.redirect(new URL("/?shop_error=not_configured", req.url), 302);
  const redirectUri = process.env.SHOP_REDIRECT_URI ?? new URL("/api/auth/shop/callback", req.url).toString();
  const { verifier, challenge, state } = newPkce();
  await savePending({ state, verifier, redirectUri });
  return Response.redirect(authorizeUrl({ state, challenge, redirectUri }), 302);
}
