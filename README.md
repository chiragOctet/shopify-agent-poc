# Shopping assistant POC (Shopify agentic commerce)

A chat assistant that finds products from Shopify stores delivering to the US (or India, with `SHOPIFY_COUNTRY=IN`),
keeps a cart per store, compares prices across stores and prepares checkout (address, shipping options, tax, total).

Two ways to check out:

- **Guest:** the address is typed in once and saved in the browser; the shopper pays on the store's own checkout.
- **Signed in with Shop:** checkout goes through Shop MCP with the buyer's own Shop sign-in. It delivers to a saved
  Shop address, lists the buyer's Shop Pay options, and pays with the one they pick (`complete_checkout`). Paying in
  the app works only once Shopify approves this client; until then Shop answers `checkout_completion_ineligible` and
  the card sends the buyer to the store's checkout, already filled in. No code change is needed when approval comes.

Built on Shopify's agent APIs (https://shopify.dev/docs/agents):

| Step | Shopify tool | Where |
|---|---|---|
| Search, product details | Global Catalog `search_catalog`, `get_product` | `src/lib/shopify/catalog.ts` |
| Cart (one per store) | store UCP `create_cart`, `update_cart`, `get_cart`, `cancel_cart` | `src/lib/shopify/store.ts` |
| Checkout prep (guest) | `create_checkout` (from cart), `update_checkout`, `get_checkout`, `cancel_checkout` | `src/lib/shopify/store.ts` |
| Sign in with Shop | OAuth 2.0 + PKCE at accounts.shop.app, scope `openid personal_agent`, encrypted httpOnly cookie | `src/lib/shop/oauth.ts`, `src/lib/shop/session.ts`, `src/app/api/auth/shop/*` |
| Checkout with Shop Pay | Shop MCP `get_account`, `create_checkout`, `update_checkout`, `get_checkout`, `complete_checkout` | `src/lib/shop/checkout.ts`, `src/components/ShopCheckoutCard.tsx` |
| Price comparison across stores | `search_catalog` + `get_product`, model check; totals via a throwaway cart and checkout | `src/lib/shopify/compare.ts` |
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

## Setting up Sign in with Shop

1. In the Shopify Dev Dashboard, open **Agents** and create an Agent Identity (or use the existing client if it is one).
2. Add the redirect URIs `http://localhost:3000/api/auth/shop/callback` and `https://<your-vercel-domain>/api/auth/shop/callback`.
   Until this is done, Shop's sign-in page answers `invalid_request` (seen 2026-12-17 with the catalog client).
3. Set `SHOP_CLIENT_ID` / `SHOP_CLIENT_SECRET` if it's a different client from `SHOPIFY_CLIENT_ID`, and `SESSION_SECRET`.
4. To pay inside the app, ask Shopify Developer Support (https://shopify.dev/support) to approve the client for
   `complete_checkout` with Shop Pay. Shop's docs: "Only approved clients can call complete_checkout."

## Known limits (tested 2026-12-09 for India, 2026-12-17 for the US)

- **US checkouts (signed out, 2026-12-17):** stores offer `dev.shopify.card` and `dev.shopify.shop_pay` payment
  handlers, but 3 of 4 test stores also needed `extension_interaction_required` (a step on the store's own page), so
  the store-checkout fallback stays necessary even after approval.
- **Shop checkout isn't tested with a signed-in buyer yet:** the update path (whole document sent back with an
  address) was tested signed out; the signed-in parts (saved addresses, Shop Pay options, `complete_checkout`) need a
  real Shop sign-in, which needs the redirect URI above.
- **Shop MCP has no cancel tool:** cancelling a Shop checkout only forgets it here; it expires after 6 hours.

- **India: payment is always on the store's page.** Indian stores publish no payment handlers (`payment_handlers: {}`), and
  checkouts come back `redirect_to_checkout_required`. The "Pay on store" button opens `continue_url`.
- **Order confirmation may not come back.** After paying, the app checks `get_checkout` for `completed` and an order.
  Stores that use a third-party one-click checkout (common in India) may never report the order to our checkout.
- **Order tracking is off** until Shopify grants this client `read_global_api_orders` (today `get_order` returns
  `orders_not_allowed`). Then set `ORDERS_ENABLED=true`. Order webhooks need the Shopify partner manager to register
  `/api/webhooks/orders`; the receiver only verifies and logs because this POC has no server storage.
- **Agent profile:** uses Shopify's example UCP profile. Publish our own before production.
- **Price comparison** (tested 2026-12-16). The catalog doesn't group the same product across stores, so we search by
  title and ask the model which listings are really the same product. Only Shopify stores are covered, and only
  listings in the same currency as the opened one (many stores price in EUR, USD, GBP…). Brands that sell only on
  their own store (common for Indian D2C) have nothing to compare. "Compare with delivery" makes and cancels a
  one-item checkout at each store, about four calls per store, so it runs only on request.
- **Currency labels.** `get_product` can return a `price_range` labelled in another currency than its variants (LEGO
  India: EUR 54–7,999 next to a variant at INR 7,999). We trust the range only when it matches the variant.
- **Shipping choice:** we pick the cheapest prepaid option over Cash on Delivery by default. `update_checkout` replaces
  the whole checkout, so every update resends items, address and the chosen option.
