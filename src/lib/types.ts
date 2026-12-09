// Shapes shared by the API routes, the agent tools and the UI. Money is in major units (₹450, not 45000).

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
};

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
};

export type Buyer = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string; // +91XXXXXXXXXX
  address1: string;
  address2?: string;
  city: string;
  region: string; // ISO 3166-2 code without country, e.g. KA
  pincode: string;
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
