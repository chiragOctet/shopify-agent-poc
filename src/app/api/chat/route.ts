import { openai } from "@ai-sdk/openai";
import { convertToModelMessages, createUIMessageStreamResponse, isStepCount, streamText, toUIMessageStream, type UIMessage } from "ai";

import { instructions } from "@/lib/agent/prompt";
import { buildTools } from "@/lib/agent/tools";
import { buyerIp } from "@/lib/buyer-ip";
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
  const tools = buildTools(shopState, await buyerIp(req));

  const result = streamText({
    model: openai(agentModel),
    instructions: instructions(shopState),
    messages: await convertToModelMessages(messages.slice(-30), { tools }),
    tools,
    stopWhen: isStepCount(6),
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({ stream: result.stream, originalMessages: messages }),
  });
}
