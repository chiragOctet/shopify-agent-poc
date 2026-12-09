import { shopifyConfig } from "./config";

// Token tier: client credentials from Dev Dashboard → Catalogs. Tokens last 60 minutes.
// Cached per serverless instance; a cold start fetches a new one.
const TOKEN_URL = "https://api.shopify.com/auth/access_token";
const RENEW_BEFORE_MS = 5 * 60 * 1000;

let token: string | null = null;
let expiresAt = 0;
let pending: Promise<string | null> | null = null;

function expiryOf(jwt: string): number {
  try {
    const payload = JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString());
    return payload.exp * 1000;
  } catch {
    return Date.now() + 60 * 60 * 1000;
  }
}

/** The access token, or null when no credentials are set (calls then go out anonymously). */
export async function bearer(): Promise<string | null> {
  const { clientId, clientSecret } = shopifyConfig;
  if (!clientId || !clientSecret) return null;
  if (token && Date.now() < expiresAt - RENEW_BEFORE_MS) return token;
  pending ??= (async () => {
    try {
      const res = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, grant_type: "client_credentials" }),
      });
      if (!res.ok) {
        console.error(`[shopify] token request failed: HTTP ${res.status}`);
        return token && Date.now() < expiresAt ? token : null;
      }
      const body = (await res.json()) as { access_token: string };
      token = body.access_token;
      expiresAt = expiryOf(token);
      return token;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

export function forgetToken() {
  token = null;
  expiresAt = 0;
}
