import { openai } from "@ai-sdk/openai";
import { convertToModelMessages, createUIMessageStreamResponse, isStepCount, streamText, toUIMessageStream, type UIMessage } from "ai";

import { instructions } from "@/lib/agent/prompt";
import { buildTools } from "@/lib/agent/tools";
import { buyerIp } from "@/lib/buyer-ip";
import { shopToken } from "@/lib/shop/session";
import { agentModel } from "@/lib/shopify/config";
import type { ShopState } from "@/lib/types";

export const maxDuration = 60;

export async function POST(req: Request) {
  const { messages, state }: { messages: UIMessage[]; state?: ShopState } = await req.json();
  const shopState: ShopState = {
    carts: { ...(state?.carts ?? {}) },
    checkouts: { ...(state?.checkouts ?? {}) },
    buyer: state?.buyer,
  };
  const ip = await buyerIp(req);
  // Signed in with Shop: checkout goes through Shop MCP with the buyer's own sign-in.
  const token = await shopToken();
  const shop = token ? { token, signals: { buyerIp: ip, userAgent: req.headers.get("user-agent") ?? undefined } } : undefined;
  // The shopper's latest message: paying from the chat needs them to have asked for it there.
  const last = [...messages].reverse().find((m) => m.role === "user");
  const shopperText = (last?.parts ?? []).map((p) => (p.type === "text" ? p.text : "")).join(" ");
  const tools = buildTools(shopState, ip, shop, shopperText);

  const result = streamText({
    model: openai(agentModel),
    instructions: instructions(shopState, !!token),
    messages: await convertToModelMessages(messages.slice(-30), { tools }),
    tools,
    stopWhen: isStepCount(6),
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({ stream: result.stream, originalMessages: messages }),
  });
}
