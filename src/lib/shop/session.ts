import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

import { cookies } from "next/headers";

import { firstNameFrom, refreshTokens, type TokenSet } from "./oauth";

/*
 * The buyer's Shop tokens live in an encrypted, httpOnly cookie (AES-256-GCM): never in localStorage, never sent to
 * the browser's JavaScript. This POC has no database, so the cookie is the session.
 */

const SESSION = "shop_session";
const PENDING = "shop_oauth";
const REFRESH_EARLY_MS = 60_000;

export type ShopSession = { access: string; refresh?: string; exp: number; name?: string };
type Pending = { state: string; verifier: string; redirectUri: string };

function key() {
  const secret = process.env.SESSION_SECRET ?? process.env.SHOP_CLIENT_SECRET ?? process.env.SHOPIFY_CLIENT_SECRET;
  if (!secret) throw new Error("Set SESSION_SECRET to use Shop sign-in");
  return createHash("sha256").update(`shop-session:${secret}`).digest();
}

function seal(value: unknown) {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([c.update(JSON.stringify(value), "utf8"), c.final()]);
  return Buffer.concat([iv, c.getAuthTag(), body]).toString("base64url");
}

function unseal<T>(sealed?: string): T | null {
  if (!sealed) return null;
  try {
    const raw = Buffer.from(sealed, "base64url");
    const d = createDecipheriv("aes-256-gcm", key(), raw.subarray(0, 12));
    d.setAuthTag(raw.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString("utf8")) as T;
  } catch {
    return null;
  }
}

const cookieOptions = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
  maxAge,
});

export async function savePending(p: Pending) {
  (await cookies()).set(PENDING, seal(p), cookieOptions(10 * 60));
}

export async function takePending(): Promise<Pending | null> {
  const jar = await cookies();
  const p = unseal<Pending>(jar.get(PENDING)?.value);
  jar.delete(PENDING);
  return p;
}

export async function saveTokens(t: TokenSet, previous?: ShopSession) {
  const s: ShopSession = {
    access: t.access_token,
    refresh: t.refresh_token ?? previous?.refresh,
    exp: Date.now() + (t.expires_in ?? 3600) * 1000,
    name: firstNameFrom(t.id_token) ?? previous?.name,
  };
  (await cookies()).set(SESSION, seal(s), cookieOptions(30 * 24 * 3600));
  return s;
}

export async function readSession(): Promise<ShopSession | null> {
  return unseal<ShopSession>((await cookies()).get(SESSION)?.value);
}

export async function clearSession() {
  (await cookies()).delete(SESSION);
}

/** A usable Shop access token for this request, refreshed when it's about to expire; null when signed out. */
export async function shopToken(): Promise<string | null> {
  const s = await readSession();
  if (!s) return null;
  if (Date.now() < s.exp - REFRESH_EARLY_MS) return s.access;
  if (!s.refresh) {
    await clearSession();
    return null;
  }
  try {
    return (await saveTokens(await refreshTokens(s.refresh), s)).access;
  } catch {
    await clearSession();
    return null;
  }
}
