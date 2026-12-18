import { createHash, randomBytes } from "node:crypto";

/*
 * "Sign in with Shop": OAuth 2.0 authorization code flow with PKCE (S256) at accounts.shop.app, for the
 * personal_agent scope on https://mcp.shop.com (shop.dev/docs/sign-in). The client is our Agent Identity from the
 * Dev Dashboard (Agents page), with this app's callback registered as a redirect URI.
 */

const ISSUER = "https://accounts.shop.app";
export const SHOP_RESOURCE = "https://mcp.shop.com"; // no trailing slash
// openid personal_agent is what shop.dev documents. dev.ucp.shopping.checkout:manage is also granted to our client
// (tested 2026-12-18) and is asked for in case completing checkouts needs it. Override with SHOP_SCOPES.
const SCOPE = process.env.SHOP_SCOPES ?? "openid personal_agent dev.ucp.shopping.checkout:manage";

export const shopClient = {
  id: process.env.SHOP_CLIENT_ID ?? process.env.SHOPIFY_CLIENT_ID,
  secret: process.env.SHOP_CLIENT_SECRET ?? process.env.SHOPIFY_CLIENT_SECRET,
};
export const shopSignInConfigured = () => !!shopClient.id && !!shopClient.secret;

export type TokenSet = { access_token: string; refresh_token?: string; expires_in?: number; id_token?: string; scope?: string };

const b64url = (b: Buffer) => b.toString("base64url");

export function newPkce() {
  const verifier = b64url(randomBytes(32));
  return { verifier, challenge: b64url(createHash("sha256").update(verifier).digest()), state: b64url(randomBytes(16)) };
}

export function authorizeUrl(p: { state: string; challenge: string; redirectUri: string }) {
  const u = new URL(`${ISSUER}/oauth/authorize`);
  u.search = new URLSearchParams({
    response_type: "code",
    client_id: shopClient.id ?? "",
    redirect_uri: p.redirectUri,
    scope: SCOPE,
    resource: SHOP_RESOURCE,
    state: p.state,
    code_challenge: p.challenge,
    code_challenge_method: "S256",
  }).toString();
  return u.toString();
}

async function tokenRequest(params: Record<string, string>): Promise<TokenSet> {
  const res = await fetch(`${ISSUER}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    // client_secret_post: the secret is what gets us a refresh token.
    body: new URLSearchParams({ ...params, client_id: shopClient.id ?? "", client_secret: shopClient.secret ?? "" }),
    signal: AbortSignal.timeout(15_000),
  });
  const data = (await res.json().catch(() => ({}))) as TokenSet & { error?: string; error_description?: string };
  if (!res.ok || !data.access_token) throw new Error(data.error_description ?? data.error ?? `Shop sign-in failed (HTTP ${res.status})`);
  return data;
}

export const exchangeCode = (code: string, verifier: string, redirectUri: string) =>
  tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri, code_verifier: verifier, resource: SHOP_RESOURCE });

export const refreshTokens = (refreshToken: string) =>
  tokenRequest({ grant_type: "refresh_token", refresh_token: refreshToken, resource: SHOP_RESOURCE });

export async function revokeToken(token: string) {
  await fetch(`${ISSUER}/oauth/revoke`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token, token_type_hint: "refresh_token", client_id: shopClient.id ?? "", client_secret: shopClient.secret ?? "" }),
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

/** The buyer's first name from the ID token, for "Signed in as …". Display only, so the signature isn't checked. */
export function firstNameFrom(idToken?: string): string | undefined {
  if (!idToken) return undefined;
  try {
    const claims = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString()) as { given_name?: string; email?: string };
    return claims.given_name ?? claims.email?.split("@")[0];
  } catch {
    return undefined;
  }
}
