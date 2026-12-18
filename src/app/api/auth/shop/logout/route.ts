import { json } from "@/lib/http";
import { revokeToken } from "@/lib/shop/oauth";
import { clearSession, readSession } from "@/lib/shop/session";

export async function POST() {
  const s = await readSession();
  if (s?.refresh) await revokeToken(s.refresh);
  await clearSession();
  return json({ ok: true });
}
