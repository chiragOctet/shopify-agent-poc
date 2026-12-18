"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { Fragment, useEffect, useRef, useState } from "react";

import { CHAT_KEY } from "@/lib/client/state";
import { market } from "@/lib/market";
import { formatMoney } from "@/lib/money";
import type { CartView, CheckoutView, DeliveredPrice, OrderView, PriceComparison, ProductCard, ProductDetail } from "@/lib/types";

import { CheckoutCard } from "./CheckoutCard";
import { CompareList } from "./PriceCompare";
import { ProductRow } from "./ProductCard";
import { useShop } from "./ShopContext";

type ToolPart = {
  type: string;
  toolCallId: string;
  state: string;
  input?: Record<string, unknown>;
  output?: Record<string, unknown>;
  errorText?: string;
};

const SUGGESTIONS = [...market.examples, "What's the return policy for the coffee in my cart?"];

const PENDING: Record<string, string> = {
  search_products: "Searching stores…",
  product_details: "Looking at the product…",
  add_to_cart: "Adding to cart…",
  update_cart_item: "Updating cart…",
  view_cart: "Checking your cart…",
  ask_store: "Asking the store…",
  start_checkout: "Preparing checkout…",
  choose_shipping: "Updating shipping…",
  checkout_status: "Checking with the store…",
  order_status: "Looking up your order…",
  compare_prices: "Comparing prices across stores…",
  pay_checkout: "Paying with Shop Pay…",
};

export function Chat({ initialMessages }: { initialMessages: UIMessage[] }) {
  const { store } = useShop();
  const [input, setInput] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const { messages, sendMessage, status, error, setMessages, stop } = useChat({
    messages: initialMessages,
    transport: new DefaultChatTransport({ api: "/api/chat" }),
  });
  const busy = status === "submitted" || status === "streaming";

  // Save tool results ({cart}, {checkout}) into the browser state, once each.
  const apply = store.applyToolOutput;
  useEffect(() => {
    for (const m of messages)
      for (const p of m.parts as ToolPart[])
        if (p.type.startsWith("tool-") && p.state === "output-available" && p.output) apply(p.toolCallId, p.output);
  }, [messages, apply]);

  useEffect(() => {
    if (status === "ready" || status === "error") localStorage.setItem(CHAT_KEY, JSON.stringify(messages.slice(-60)));
  }, [messages, status]);

  useEffect(() => {
    // Braces matter: smooth scrollIntoView returns a Promise in newer browsers, and an effect must not return one.
    bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length, status]);

  const send = (text: string) => {
    if (!text.trim() || busy) return;
    const { carts, checkouts, buyer } = store.stateRef.current;
    sendMessage({ text }, { body: { state: { carts, checkouts, buyer } } });
    setInput("");
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto flex max-w-3xl flex-col gap-5 px-4 py-6">
          {!messages.length ? (
            <div className="mt-10 text-center">
              <h1 className="text-2xl font-semibold text-zinc-900">What are you shopping for?</h1>
              <p className="mt-2 text-sm text-zinc-500">I search Shopify stores that deliver to {market.name}, fill your cart and get checkout ready.</p>
              <div className="mt-6 flex flex-wrap justify-center gap-2">
                {SUGGESTIONS.map((s) => (
                  <button key={s} onClick={() => send(s)} className="rounded-full border border-zinc-300 bg-white px-3.5 py-1.5 text-sm text-zinc-700 hover:border-zinc-500">
                    {s}
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {messages.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className="self-end rounded-2xl rounded-br-sm bg-zinc-900 px-4 py-2 text-sm text-white">
                {m.parts.map((p, i) => (p.type === "text" ? <Fragment key={i}>{p.text}</Fragment> : null))}
              </div>
            ) : (
              <div key={m.id} className="flex flex-col gap-3">
                {(m.parts as ToolPart[]).map((p, i) => {
                  if (p.type === "text") return <Text key={i} text={(p as unknown as { text: string }).text} />;
                  if (p.type.startsWith("tool-")) return <ToolView key={p.toolCallId} part={p} />;
                  return null;
                })}
              </div>
            ),
          )}
          {status === "submitted" ? <div className="text-sm text-zinc-400">Thinking…</div> : null}
          {error ? <div className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">Something went wrong: {error.message}</div> : null}
          <div ref={bottom} />
        </div>
      </div>

      <div className="border-t border-zinc-200 bg-white">
        <form
          className="mx-auto flex max-w-3xl items-center gap-2 px-4 py-3"
          onSubmit={(e) => {
            e.preventDefault();
            send(input);
          }}
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask for a product, add to cart, check out…"
            className="flex-1 rounded-full border border-zinc-300 px-4 py-2.5 text-sm outline-none focus:border-zinc-900"
          />
          {busy ? (
            <button type="button" onClick={stop} className="rounded-full border border-zinc-300 px-4 py-2.5 text-sm">
              Stop
            </button>
          ) : (
            <button className="rounded-full bg-zinc-900 px-4 py-2.5 text-sm font-medium text-white disabled:opacity-40" disabled={!input.trim()}>
              Send
            </button>
          )}
          {messages.length ? (
            <button
              type="button"
              onClick={() => {
                setMessages([]);
                localStorage.removeItem(CHAT_KEY);
              }}
              className="text-xs text-zinc-400 hover:text-zinc-700"
            >
              New chat
            </button>
          ) : null}
        </form>
      </div>
    </div>
  );
}

/** Minimal markdown: **bold** and line breaks. */
function Text({ text }: { text: string }) {
  if (!text.trim()) return null;
  return (
    <div className="max-w-[85%] whitespace-pre-wrap text-[15px] leading-relaxed text-zinc-800">
      {text.split(/(\*\*[^*]+\*\*)/g).map((chunk, i) =>
        chunk.startsWith("**") && chunk.endsWith("**") ? <strong key={i}>{chunk.slice(2, -2)}</strong> : <Fragment key={i}>{chunk}</Fragment>,
      )}
    </div>
  );
}

function ToolView({ part }: { part: ToolPart }) {
  const { openCart, openProduct } = useShop();
  const name = part.type.slice(5);
  if (part.state === "output-error") return <Note tone="error">Couldn&apos;t finish that: {part.errorText}</Note>;
  if (part.state !== "output-available") return <Note>{PENDING[name] ?? "Working…"}</Note>;
  const out = part.output ?? {};
  if (typeof out.error === "string") return <Note tone="warn">{out.error}</Note>;

  switch (name) {
    case "search_products":
      return <ProductRow products={(out.products as ProductCard[]) ?? []} />;
    case "product_details": {
      const p = out.product as ProductDetail;
      return (
        <button onClick={() => openProduct(p)} className="flex max-w-sm items-center gap-3 rounded-xl border border-zinc-200 bg-white p-2 text-left hover:border-zinc-400">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {p.images[0] ? <img src={p.images[0]} alt="" className="h-14 w-14 rounded-lg object-cover" /> : null}
          <span className="min-w-0 text-sm">
            <span className="block truncate font-medium">{p.title}</span>
            <span className="text-zinc-500">
              {p.brand} · {formatMoney(p.price, p.currency)} {Object.values(p.selected).length ? `· ${Object.values(p.selected).join(" / ")}` : ""}
            </span>
          </span>
        </button>
      );
    }
    case "compare_prices": {
      const comparison = out.comparison as PriceComparison;
      const opened = comparison.offers.find((o) => o.current);
      return (
        <div className="w-full max-w-md rounded-xl border border-zinc-200 bg-white p-3">
          <div className="text-sm font-semibold text-zinc-900">Prices for {opened?.title ?? "this product"}</div>
          <CompareList comparison={comparison} delivered={out.delivered as DeliveredPrice[] | undefined} />
          {out.needsAddress ? <p className="mt-1 text-[11px] text-zinc-500">Add a delivery address to compare with shipping.</p> : null}
        </div>
      );
    }
    case "add_to_cart":
    case "update_cart_item": {
      const cart = out.cart as CartView | null;
      return (
        <button onClick={openCart} className="self-start rounded-full bg-emerald-50 px-3 py-1 text-xs font-medium text-emerald-800 hover:bg-emerald-100">
          {cart
            ? `Cart at ${cart.shopName}: ${cart.lines.map((l) => `${l.quantity}× ${l.variant ?? l.title}`).join(", ")} · ${formatMoney(cart.subtotal, cart.currency)}. View cart`
            : "Cart emptied"}
        </button>
      );
    }
    case "view_cart":
      return (
        <button onClick={openCart} className="self-start rounded-full bg-zinc-100 px-3 py-1 text-xs font-medium text-zinc-700">
          Open cart
        </button>
      );
    case "ask_store": {
      const links = (out.links as { url?: string; title?: string }[]) ?? [];
      return (
        <div className="max-w-[85%] rounded-xl border border-zinc-200 bg-white p-3 text-sm">
          <div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-zinc-500">From {String(out.store)}</div>
          <div className="text-zinc-700">{String(out.answer || "The store didn't have an answer.")}</div>
          {links.length ? (
            <div className="mt-1.5 flex flex-wrap gap-2 text-xs">
              {links.filter((l) => l.url).map((l) => (
                <a key={l.url} href={l.url} target="_blank" rel="noreferrer" className="text-zinc-500 underline">
                  {l.title ?? "link"}
                </a>
              ))}
            </div>
          ) : null}
        </div>
      );
    }
    case "start_checkout":
    case "choose_shipping":
    case "checkout_status":
    case "pay_checkout": {
      const c = out.checkout as CheckoutView;
      return (
        <div className="max-w-md">
          <CheckoutCard shop={c.shop} snapshot={c} />
        </div>
      );
    }
    case "order_status": {
      const o = out.order as OrderView | undefined;
      if (!o) return null;
      return (
        <div className="max-w-md rounded-xl border border-zinc-200 bg-white p-3 text-sm">
          <div className="font-medium">Order {o.label ?? o.id}</div>
          {o.events.map((e, i) => (
            <div key={i} className="text-xs text-zinc-600">
              {e.type.replace(/_/g, " ")} {e.trackingUrl ? <a className="underline" href={e.trackingUrl} target="_blank" rel="noreferrer">track</a> : null}
            </div>
          ))}
          {o.permalinkUrl ? (
            <a href={o.permalinkUrl} target="_blank" rel="noreferrer" className="text-xs underline">
              Order page
            </a>
          ) : null}
        </div>
      );
    }
  }
  return null;
}

function Note({ children, tone }: { children: React.ReactNode; tone?: "warn" | "error" }) {
  const color = tone === "error" ? "text-red-600" : tone === "warn" ? "text-amber-700" : "text-zinc-400";
  return <div className={`text-sm ${color}`}>{children}</div>;
}
