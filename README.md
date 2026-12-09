# Shopping assistant POC (Shopify agentic commerce)

A chat assistant that finds products from Shopify stores delivering to India, keeps a cart per store, prepares checkout
(address, shipping options, tax, total), and hands the shopper to the store's own checkout to pay.

Built on Shopify's agent APIs (https://shopify.dev/docs/agents):

| Step | Shopify tool | Where |
|---|---|---|
| Search, product details | Global Catalog `search_catalog`, `get_product` | `src/lib/shopify/catalog.ts` |
| Cart (one per store) | store UCP `create_cart`, `update_cart`, `get_cart`, `cancel_cart` | `src/lib/shopify/store.ts` |
| Checkout prep | `create_checkout` (from cart), `update_checkout`, `get_checkout`, `cancel_checkout` | `src/lib/shopify/store.ts` |
| Store Q&A (returns, policies) | `ask_business` | `src/lib/shopify/store.ts` |
| Order tracking | `get_order` (needs `read_global_api_orders`) | `src/lib/shopify/store.ts`, off by default |
| Order webhooks | HMAC-verified receiver | `src/app/api/webhooks/orders/route.ts` |

The agent (`src/app/api/chat/route.ts`, `src/lib/agent/`) uses the AI SDK with OpenAI tool calling. The UI works without
the agent too: product modal, cart panel and checkout card call `/api/product`, `/api/cart` and `/api/checkout` directly.

State (carts, checkouts, saved address, chat) lives in the browser's localStorage and is sent with each chat request.

## Run locally

```bash
cp .env.example .env.local   # fill OPENAI_API_KEY, SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET
npm install
npm run dev
```

## Deploy to Vercel

Import the repo in Vercel and set the same env vars. Nothing else is needed (no database).

## Known limits (tested 2026-12-09)

- **Payment is always on the store's page.** Indian stores publish no payment handlers (`payment_handlers: {}`), and
  checkouts come back `redirect_to_checkout_required`. The "Pay on store" button opens `continue_url`.
- **Order confirmation may not come back.** After paying, the app checks `get_checkout` for `completed` and an order.
  Stores that use a third-party one-click checkout (common in India) may never report the order to our checkout.
- **Order tracking is off** until Shopify grants this client `read_global_api_orders` (today `get_order` returns
  `orders_not_allowed`). Then set `ORDERS_ENABLED=true`. Order webhooks need the Shopify partner manager to register
  `/api/webhooks/orders`; the receiver only verifies and logs because this POC has no server storage.
- **Agent profile:** uses Shopify's example UCP profile. Publish our own before production.
- **Shipping choice:** we pick the cheapest prepaid option over Cash on Delivery by default. `update_checkout` replaces
  the whole checkout, so every update resends items, address and the chosen option.
