import { exchangeCode } from "@/lib/shop/oauth";
import { saveTokens, takePending } from "@/lib/shop/session";

/** Shop sends the buyer back here with ?code&state (or ?error). */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const back = (q: string) => Response.redirect(new URL(`/${q}`, req.url), 302);
  const pending = await takePending();
  const error = url.searchParams.get("error");
  if (error) return back(`?shop_error=${encodeURIComponent(error)}`);
  const code = url.searchParams.get("code");
  if (!pending || !code || url.searchParams.get("state") !== pending.state) return back("?shop_error=state_mismatch");
  try {
    await saveTokens(await exchangeCode(code, pending.verifier, pending.redirectUri));
    return back("?shop_signed_in=1");
  } catch (e) {
    console.error("[shop] token exchange failed:", (e as Error).message);
    return back("?shop_error=token_exchange_failed");
  }
}
