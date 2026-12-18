import { bearer, forgetToken } from "./auth";
import { shopifyConfig } from "./config";

export class ShopifyError extends Error {
  constructor(
    message: string,
    public code?: string,
    public continueUrl?: string,
  ) {
    super(message);
  }
}

type Json = Record<string, unknown>;

let rpcId = 1;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Call one UCP tool over MCP (JSON-RPC 2.0) and return its structured content, without the `ucp` envelope.
 * Tool errors (isError) throw ShopifyError carrying Shopify's message code.
 */
export async function callTool<T = Json>(
  endpoint: string,
  name: string,
  args: Json,
  opts: { buyerIp?: string; idempotent?: boolean; keepUcp?: boolean } = {},
  attempt = 0,
): Promise<T> {
  const meta: Json = { "ucp-agent": { profile: shopifyConfig.profileUrl } };
  if (opts.idempotent) meta["idempotency-key"] = crypto.randomUUID();
  const headers: Record<string, string> = {
    "content-type": "application/json",
    accept: "application/json, text/event-stream",
  };
  if (opts.buyerIp) headers["Shopify-Buyer-IP"] = opts.buyerIp;
  const tok = await bearer();
  if (tok) headers.authorization = `Bearer ${tok}`;

  let res: Response;
  try {
    res = await fetch(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id: rpcId++, method: "tools/call", params: { name, arguments: { meta, ...args } } }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    if (attempt === 0) return callTool(endpoint, name, args, opts, 1);
    throw new ShopifyError(`Shopify is unreachable (${(e as Error).name})`);
  }

  if (res.status === 401 && tok && attempt === 0) {
    forgetToken();
    return callTool(endpoint, name, args, opts, 1);
  }
  if (res.status === 429 && attempt === 0) {
    const wait = Math.min(3, Math.max(0.5, Number(res.headers.get("retry-after")) || 1));
    await sleep(wait * 1000);
    return callTool(endpoint, name, args, opts, 1);
  }
  if (res.status >= 500 && attempt === 0) {
    await sleep(500);
    return callTool(endpoint, name, args, opts, 1);
  }
  if (res.status === 429) throw new ShopifyError("Shopify is busy right now. Try again in a moment.", "rate_limited");
  if (res.status >= 400) throw new ShopifyError(`Shopify returned HTTP ${res.status}`, `http_${res.status}`);

  const payload = (await res.json()) as {
    error?: { message?: string };
    result?: { isError?: boolean; structuredContent?: Json; content?: { text?: string }[] };
  };
  if (payload.error) throw new ShopifyError(payload.error.message ?? "Shopify error");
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
    const msgs = (content.messages as { code?: string; content?: string }[] | undefined) ?? [];
    const first = msgs[0];
    throw new ShopifyError(
      first?.content ?? (content.text as string) ?? "Shopify error",
      first?.code,
      content.continue_url as string | undefined,
    );
  }
  if (!opts.keepUcp) delete content.ucp; // the envelope carries payment_handlers, which the store-mode check reads
  return content as T;
}

export const storeEndpoint = (shop: string) => `https://${shop}/api/ucp/mcp`;
