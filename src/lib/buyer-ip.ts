// Shopify's token tier wants the shopper's own IP on every store call (Shopify-Buyer-IP); missing gives HTTP 422.
// On Vercel it's the first x-forwarded-for entry. Locally that's a loopback address, so we fall back to this
// machine's public IP (fetched once).
let devIp: Promise<string | undefined> | null = null;

const isPrivate = (ip: string) =>
  /^(::1|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|fc|fd|fe80|::ffff:127\.)/i.test(ip) || ip === "localhost";

export async function buyerIp(req: Request): Promise<string | undefined> {
  const fwd = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "";
  if (fwd && !isPrivate(fwd)) return fwd;
  devIp ??= fetch("https://api.ipify.org", { signal: AbortSignal.timeout(3000) })
    .then((r) => r.text())
    .then((t) => t.trim() || undefined)
    .catch(() => undefined);
  return devIp;
}
