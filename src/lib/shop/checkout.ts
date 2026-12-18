import { randomUUID } from "node:crypto";

import { market } from "../market";
import { checkoutView, type RawCheckout } from "../shopify/store";
import { ShopifyError } from "../shopify/mcp";
import type { CartView, CheckoutView, PaymentInstrument, ShopAccount } from "../types";
import { callShop, signalsArg, type Signals } from "./mcp";
import { recordCheckoutMode } from "./store-mode";

/*
 * Checkout for a buyer signed in with Shop, through Shop MCP (shop.dev/docs/checkout):
 *   create_checkout from the cart's items → update_checkout with one of the buyer's saved Shop addresses, copied
 *   unchanged → the buyer picks a shipping option and one of their Shop Pay options → complete_checkout, sent once.
 * complete_checkout works only for clients Shop has approved. Until then Shop answers requires_escalation
 * (checkout_completion_ineligible) and the buyer finishes on the store's page through continue_url, with the
 * items and address already filled in. The same code then pays in the app once approval is granted.
 */

type RawAddress = Record<string, unknown> & { id?: string };
type RawInstrument = Record<string, unknown> & {
  id?: string;
  handler_id?: string;
  type?: string;
  display?: { description?: string; brand?: string; last_digits?: string; funding_instruments?: { display?: { description?: string; brand?: string; last_digits?: string } }[] };
};
type RawShopCheckout = RawCheckout & {
  payment?: { instruments?: RawInstrument[] };
  fulfillment?: { methods?: (NonNullable<NonNullable<RawCheckout["fulfillment"]>["methods"]>[number] & { destinations?: RawAddress[] })[] };
};
type RawAccount = {
  addresses?: RawAddress[];
  preferred_address_id?: string;
  selectable_instruments?: RawInstrument[];
  preferred_instrument_id?: string;
  first_name?: string;
  given_name?: string;
  name?: string;
};

const meta = () => ({ "idempotency-key": randomUUID() });

// ---------- Views ----------

function addressLabel(a: RawAddress) {
  const s = (k: string) => (typeof a[k] === "string" ? (a[k] as string) : "");
  const name = [s("first_name"), s("last_name")].filter(Boolean).join(" ");
  const street = s("street_address") || s("address1");
  const city = s("address_locality") || s("city");
  const region = s("address_region") || s("province_code");
  const zip = s("postal_code") || s("zip");
  return [name, street, [city, region, zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") || "Saved address";
}

function instrumentLabel(i: RawInstrument) {
  const d = i.display ?? {};
  const f = d.funding_instruments?.[0]?.display ?? {};
  const card = (x: { brand?: string; last_digits?: string }) =>
    x.last_digits ? `${x.brand ? x.brand[0].toUpperCase() + x.brand.slice(1) : "Card"} •••• ${x.last_digits}` : undefined;
  const base = d.description ?? card(d) ?? f.description ?? card(f) ?? "Shop Pay";
  return i.type === "shop_pay" && !/shop pay/i.test(base) ? `Shop Pay · ${base}` : base;
}

export function accountView(raw: RawAccount, name?: string): ShopAccount {
  return {
    signedIn: true,
    available: true,
    name: name ?? raw.first_name ?? raw.given_name ?? raw.name,
    addresses: (raw.addresses ?? []).filter((a) => a.id).map((a) => ({ id: a.id!, label: addressLabel(a) })),
    preferredAddressId: raw.preferred_address_id,
    payment: (raw.selectable_instruments ?? []).filter((i) => i.id).map((i) => ({ id: i.id!, label: instrumentLabel(i) })),
  };
}

function shopView(raw: RawShopCheckout, shop: string, shopName: string, account?: RawAccount): CheckoutView {
  const base = checkoutView(raw, shop, shopName);
  const method = raw.fulfillment?.methods?.find((m) => m.type === "shipping");
  const instruments: PaymentInstrument[] = (raw.payment?.instruments ?? [])
    .filter((i) => i.id)
    .map((i) => ({ id: i.id!, label: instrumentLabel(i), type: i.type ?? "unknown" }));
  recordCheckoutMode(shop, raw.messages ?? [], raw.status === "ready_for_complete" && instruments.length > 0);
  return {
    ...base,
    via: "shop",
    instruments,
    summary: (raw.messages ?? []).find((m) => m.code === "checkout_summary")?.content,
    messages: base.messages.filter((m) => m.code !== "checkout_summary"),
    addresses: account ? accountView(account).addresses : undefined,
    addressId: method?.selected_destination_id,
  };
}

// ---------- Writes ----------

/**
 * update_checkout replaces the whole document: send back what Shop returned, minus the parts the docs say to drop
 * (root next, signals, attribution) and the ucp envelope.
 */
function editable(raw: RawShopCheckout): Record<string, unknown> {
  const doc = structuredClone(raw) as Record<string, unknown>;
  for (const k of ["ucp", "next", "signals", "attribution"]) delete doc[k];
  return doc;
}

/** Same place: same id, or the same street, city and postal code (Shop may have filled the address in already). */
function sameAddress(a: RawAddress, b: RawAddress) {
  if (a.id && a.id === b.id) return true;
  const key = (x: RawAddress) =>
    ["street_address", "address_locality", "postal_code"].map((k) => String(x[k] ?? "").trim().toLowerCase()).join("|");
  return key(a) !== "||" && key(a) === key(b);
}

function shippingMethod(doc: Record<string, unknown>) {
  const f = (doc.fulfillment ??= {}) as { methods?: Record<string, unknown>[] };
  f.methods ??= [];
  let m = f.methods.find((x) => x.type === "shipping");
  if (!m) f.methods.push((m = { type: "shipping" }));
  return m;
}

/** Whether the checkout already delivers to this address (then there's nothing to send). */
function deliversTo(raw: RawShopCheckout, address: RawAddress) {
  const m = raw.fulfillment?.methods?.find((x) => x.type === "shipping");
  const selected = m?.destinations?.find((d) => d.id && d.id === m.selected_destination_id);
  return !!selected && sameAddress(selected, address);
}

/**
 * Point the checkout at one of the buyer's saved Shop addresses. If an equal destination is already on the checkout
 * (Shop fills in the buyer's address itself), select that one: adding it again gives duplicate_delivery_address.
 */
function withAddress(doc: Record<string, unknown>, address: RawAddress) {
  const m = shippingMethod(doc);
  const destinations = (m.destinations as RawAddress[] | undefined) ?? [];
  const existing = destinations.find((d) => sameAddress(d, address));
  if (existing?.id) {
    m.selected_destination_id = existing.id;
  } else {
    m.destinations = [...destinations, address]; // copied unchanged: never retype a Shop address
    m.selected_destination_id = address.id;
  }
  delete m.groups; // a new address gets new shipping options
  return doc;
}

const getAccount = (token: string) => callShop<RawAccount>("get_account", {}, { token, read: true });

export async function shopAccount(token: string, name?: string) {
  return accountView(await getAccount(token), name);
}

export async function getShopCheckout(token: string, shop: string, shopName: string, id: string) {
  return shopView(await callShop<RawShopCheckout>("get_checkout", { shop, id }, { token, read: true }), shop, shopName);
}

/** A checkout for one store's cart, delivering to a saved Shop address (the preferred one unless addressId says). */
export async function startShopCheckout(token: string, cart: CartView, addressId: string | undefined, s: Signals) {
  let raw = await callShop<RawShopCheckout>(
    "create_checkout",
    {
      shop: cart.shop,
      checkout: {
        line_items: cart.lines.map((l) => ({ item: { id: l.variantId }, quantity: l.quantity })),
        context: { address_country: market.country },
      },
      meta: meta(),
      ...signalsArg(s),
    },
    { token },
  );
  const account = await getAccount(token);
  const addresses = account.addresses ?? [];
  const address = addresses.find((a) => a.id === (addressId ?? account.preferred_address_id)) ?? addresses[0];
  if (address && !deliversTo(raw, address)) {
    raw = await callShop<RawShopCheckout>(
      "update_checkout",
      { shop: cart.shop, id: raw.id, checkout: withAddress(editable(raw), address), meta: meta(), ...signalsArg(s) },
      { token },
    );
  }
  return shopView(raw, cart.shop, cart.shopName, account);
}

export async function chooseShopShipping(token: string, c: CheckoutView, optionId: string, s: Signals) {
  const raw = await callShop<RawShopCheckout>("get_checkout", { shop: c.shop, id: c.id }, { token, read: true });
  const doc = editable(raw);
  const m = ((doc.fulfillment as { methods?: Record<string, unknown>[] } | undefined)?.methods ?? []).find((x) => x.type === "shipping");
  const group = (m?.groups as { selected_option_id?: string }[] | undefined)?.[0];
  if (!group) throw new ShopifyError("This checkout has no shipping choice yet", "no_shipping_options");
  group.selected_option_id = optionId;
  const next = await callShop<RawShopCheckout>("update_checkout", { shop: c.shop, id: c.id, checkout: doc, meta: meta(), ...signalsArg(s) }, { token });
  return shopView(next, c.shop, c.shopName);
}

/** Deliver to another of the buyer's saved Shop addresses. */
export async function changeShopAddress(token: string, c: CheckoutView, addressId: string, s: Signals) {
  const [raw, account] = await Promise.all([
    callShop<RawShopCheckout>("get_checkout", { shop: c.shop, id: c.id }, { token, read: true }),
    getAccount(token),
  ]);
  const address = (account.addresses ?? []).find((a) => a.id === addressId);
  if (!address) throw new ShopifyError("That address isn't in your Shop account anymore", "address_not_found");
  const next = await callShop<RawShopCheckout>(
    "update_checkout",
    { shop: c.shop, id: c.id, checkout: withAddress(editable(raw), address), meta: meta(), ...signalsArg(s) },
    { token },
  );
  return shopView(next, c.shop, c.shopName, account);
}

/**
 * Pay with the Shop Pay option the buyer picked. complete_checkout is sent once and never repeated: when the outcome
 * is unclear, get_checkout decides (only "completed" with an order means it went through).
 */
export async function completeShopCheckout(token: string, c: CheckoutView, instrumentId: string, s: Signals) {
  const raw = await callShop<RawShopCheckout>("get_checkout", { shop: c.shop, id: c.id }, { token, read: true });
  if (raw.status === "completed") return shopView(raw, c.shop, c.shopName);
  if (raw.status !== "ready_for_complete") {
    // Not payable here (missing info, or the store needs its own page): show the buyer why.
    return shopView(raw, c.shop, c.shopName);
  }
  const chosen = (raw.payment?.instruments ?? []).find((i) => i.id === instrumentId);
  if (!chosen) throw new ShopifyError("That payment option isn't offered for this checkout anymore. Pick another.", "instrument_not_offered");

  let result: RawShopCheckout;
  try {
    result = await callShop<RawShopCheckout>(
      "complete_checkout",
      {
        shop: c.shop,
        id: c.id,
        // Copied exactly as Shop returned it, marked selected.
        checkout: { payment: { instruments: [{ ...chosen, selected: true }] } },
        meta: meta(),
        ...signalsArg(s),
      },
      { token },
    );
  } catch (e) {
    if (e instanceof ShopifyError && e.code !== "ambiguous_outcome" && e.code !== "rate_limited") throw e;
    result = await callShop<RawShopCheckout>("get_checkout", { shop: c.shop, id: c.id }, { token, read: true });
  }
  // complete_in_progress: Shop is still working; read again shortly.
  for (let i = 0; i < 5 && result.status === "complete_in_progress"; i++) {
    await new Promise((r) => setTimeout(r, 1500));
    result = await callShop<RawShopCheckout>("get_checkout", { shop: c.shop, id: c.id }, { token, read: true });
  }
  return shopView(result, c.shop, c.shopName);
}
