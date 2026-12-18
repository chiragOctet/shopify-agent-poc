import { ShopifyError } from "../shopify/mcp";

/*
 * Shop MCP (https://mcp.shop.com/, docs at shop.dev). The same cart and checkout tools as a store's own endpoint,
 * plus the signed-in buyer's Shop account: saved addresses and Shop Pay. Calls are stateless JSON-RPC (no
 * initialize, no session id). The buyer's Shop token goes only in the Authorization header, only to this host.
 */

const ENDPOINT = "https://mcp.shop.com/";
const PROTOCOL = "2026-07-28";
const CLIENT = { name: "shopping-assistant-poc", version: "0.2.0" };

type Json = Record<string, unknown>;
let rpcId = 1;

export type Signals = { buyerIp?: string; userAgent?: string };

/** UCP signals Shop asks for when a server acts for a browser; only what we actually observed. */
export function signalsArg(s: Signals = {}) {
  const out: Record<string, string> = {};
  if (s.buyerIp) out["dev.ucp.buyer_ip"] = s.buyerIp;
  if (s.userAgent) out["dev.ucp.user_agent"] = s.userAgent;
  return Object.keys(out).length ? { signals: out } : {};
}

/**
 * Call one Shop MCP tool. Errors throw ShopifyError: code "sign_in_required" (401), "insufficient_scope" (403),
 * Shop's own codes from _meta["com.shopify/error"] (rate_limited, ambiguous_outcome, delegation_denied…), or the
 * first message code of a service error. Only reads are retried, and only once after a rate limit.
 */
export async function callShop<T = Json>(name: string, args: Json, opts: { token?: string | null; read?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": PROTOCOL,
    "Mcp-Method": "tools/call",
    "Mcp-Name": name,
  };
  if (opts.token) headers.authorization = `Bearer ${opts.token}`;
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: rpcId++,
    method: "tools/call",
    params: {
      name,
      arguments: args,
      _meta: {
        "io.modelcontextprotocol/protocolVersion": PROTOCOL,
        "io.modelcontextprotocol/clientInfo": CLIENT,
        "io.modelcontextprotocol/clientCapabilities": {},
      },
    },
  });

  let res: Response;
  try {
    res = await fetch(ENDPOINT, { method: "POST", headers, body, signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    // For a write we can't know whether it happened: the caller must read before doing anything else.
    throw new ShopifyError(`Shop is unreachable (${(e as Error).name})`, opts.read ? "unreachable" : "ambiguous_outcome");
  }

  if (res.status === 401) {
    const invalid = /invalid_token/.test(res.headers.get("www-authenticate") ?? "");
    throw new ShopifyError(invalid ? "Your Shop sign-in expired. Sign in again." : "Sign in with Shop to do this.", "sign_in_required");
  }
  if (res.status === 403) throw new ShopifyError("Shop didn't allow this. Try signing in with Shop again.", "insufficient_scope");
  if (res.status === 429 && opts.read) {
    const wait = Math.min(5, Math.max(1, Number(res.headers.get("retry-after")) || 1));
    await new Promise((r) => setTimeout(r, wait * 1000));
    return callShop(name, args, { ...opts, read: false });
  }
  if (res.status === 429) throw new ShopifyError("Shop is busy right now. Try again in a moment.", "rate_limited");
  if (res.status >= 500) throw new ShopifyError("Shop is having trouble right now. Try again shortly.", opts.read ? `http_${res.status}` : "ambiguous_outcome");

  const text = await res.text();
  let payload: { error?: { code?: number; message?: string }; result?: { isError?: boolean; structuredContent?: Json; content?: { text?: string }[]; _meta?: Json } };
  try {
    payload = JSON.parse(text.startsWith("event:") || text.startsWith("data:") ? (text.split("\n").find((l) => l.startsWith("data:")) ?? "").slice(5) : text);
  } catch {
    throw new ShopifyError(`Shop returned HTTP ${res.status}`, `http_${res.status}`);
  }
  if (payload.error) throw new ShopifyError(payload.error.message ?? "Shop error", `rpc_${payload.error.code ?? "error"}`);

  const result = payload.result ?? {};
  let content = result.structuredContent;
  if (!content && result.content?.[0]?.text) {
    try {
      content = JSON.parse(result.content[0].text);
    } catch {
      content = { text: result.content[0].text };
    }
  }
  content ??= {};

  if (result.isError) {
    const meta = result._meta?.["com.shopify/error"];
    const metaCode = typeof meta === "string" ? meta : (meta as { code?: string } | undefined)?.code;
    const msgs = (content.messages as { code?: string; content?: string }[] | undefined) ?? [];
    throw new ShopifyError(
      msgs[0]?.content ?? (content.text as string | undefined) ?? result.content?.[0]?.text ?? "Shop error",
      metaCode ?? msgs[0]?.code,
      content.continue_url as string | undefined,
    );
  }
  // A service-answered error comes back as a normal result with ucp.status "error".
  const ucp = content.ucp as { status?: string } | undefined;
  if (ucp?.status === "error") {
    const msgs = (content.messages as { code?: string; content?: string }[] | undefined) ?? [];
    throw new ShopifyError(msgs[0]?.content ?? "Shop error", msgs[0]?.code, content.continue_url as string | undefined);
  }
  return content as T;
}
