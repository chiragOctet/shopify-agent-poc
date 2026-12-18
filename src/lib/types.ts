// Shapes shared by the API routes, the agent tools and the UI. Money is in major units ($4.50, not 450).

export type ProductCard = {
  id: string; // gid://shopify/p/...
  title: string;
  brand: string;
  shop: string; // store domain, e.g. brand.myshopify.com
  image?: string;
  price?: number;
  listPrice?: number;
  currency: string;
  priceFrom: boolean;
  variantId?: string;
  variantTitle?: string;
  rating?: number;
  ratingCount?: number;
  url?: string;
  checkoutMode?: CheckoutMode; // whether this store's checkout can be paid inside the app (filled in after a check)
};

/** in_app: checkout can finish in the app with Shop Pay. store_page: the store needs its own checkout page. */
export type CheckoutMode = "in_app" | "store_page";

export type ProductOption = { name: string; values: { label: string; available: boolean }[] };

export type ProductDetail = ProductCard & {
  images: string[];
  options: ProductOption[];
  selected: Record<string, string>;
  inStock: boolean;
  description: string;
  highlights: string[];
  policies: Record<string, string>;
};

/** One store's listing of the product being compared. `brand` is the store's name, as on every ProductCard. */
export type Offer = ProductCard & {
  inStock: boolean;
  current: boolean; // the listing the shopper opened
  sameSize: boolean; // false when the size, capacity or pack differs from what the shopper chose
  note?: string; // e.g. "30 oz, not 40 oz" or "Size M not sold here"
};

export type PriceComparison = {
  productId: string;
  currency: string;
  offers: Offer[]; // cheapest first; includes the current listing
  matchedBy: "ai" | "title";
  otherCurrency: number; // close titles left out because the store prices in another currency
};

/** The price at one store once shipping and tax are added for the shopper's saved address. */
export type DeliveredPrice = {
  shop: string;
  variantId: string;
  total?: number;
  shipping?: number;
  tax?: number;
  cod?: boolean; // only Cash on Delivery was offered
  error?: string;
};

export type CartLine = {
  lineId: string;
  variantId: string;
  title: string; // product title
  variant?: string; // e.g. "M / White"
  image?: string;
  price: number;
  quantity: number;
  lineTotal: number;
};

export type CartView = {
  shop: string;
  shopName: string;
  id: string;
  currency: string;
  lines: CartLine[];
  subtotal: number;
  total: number;
};

export type ShippingOption = { id: string; title: string; amount: number; cod: boolean; note?: string };

export type CheckoutMessage = { code: string; content: string; severity: string };

export type CheckoutView = {
  shop: string;
  shopName: string;
  id: string;
  cartId?: string;
  status: string; // incomplete | requires_escalation | ready_for_complete | complete_in_progress | completed | canceled
  currency: string;
  lines: CartLine[];
  subtotal: number;
  shipping?: number;
  tax?: number;
  discount?: number;
  total: number;
  shippingOptions: ShippingOption[];
  selectedOptionId?: string;
  hasAddress: boolean;
  messages: CheckoutMessage[];
  continueUrl?: string; // the buyer's own link to the store's checkout; never log it
  order?: { id: string; label?: string; permalinkUrl?: string };
  expiresAt?: string;
  policies: { type: string; title: string; url: string }[];
  payStartedAt?: number; // set in the browser when the shopper opens the store's checkout
  // Checkouts made through Shop MCP for a buyer signed in with Shop:
  via?: "shop";
  instruments?: PaymentInstrument[]; // the buyer's Shop Pay options; the buyer must pick one (never preselected)
  summary?: string; // Shop's checkout_summary message, shown exactly as sent (markdown)
  addresses?: { id: string; label: string }[]; // the buyer's saved Shop addresses
  addressId?: string; // the one this checkout delivers to
};

export type PaymentInstrument = { id: string; label: string; type: string };

/** The signed-in Shop buyer, as the browser sees it (no tokens). */
export type ShopAccount = {
  signedIn: boolean;
  available: boolean; // Shop sign-in is configured on the server
  name?: string;
  addresses: { id: string; label: string }[];
  preferredAddressId?: string;
  payment: { id: string; label: string }[];
};

export type Buyer = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string; // E.164, e.g. +12125550123
  address1: string;
  address2?: string;
  city: string;
  region: string; // ISO 3166-2 code without country, e.g. NY
  postalCode: string; // ZIP code or pincode
};

export type OrderView = {
  id: string;
  label?: string;
  permalinkUrl?: string;
  currency: string;
  total?: number;
  lines: { title: string; quantity: number; status?: string }[];
  events: { type: string; at?: string; trackingUrl?: string; trackingNumber?: string; carrier?: string }[];
  adjustments: { type: string; status?: string }[];
};

/** Everything the browser keeps (localStorage) and sends with each chat request. */
export type ShopState = {
  carts: Record<string, CartView>; // by store domain
  checkouts: Record<string, CheckoutView>; // by store domain
  buyer?: Buyer;
};
