import { IN_REGIONS, US_REGIONS } from "./client/regions";

/*
 * The market the app sells into, shared by the server and the browser. Set SHOPIFY_COUNTRY (US by default);
 * next.config.ts passes it to the browser as NEXT_PUBLIC_MARKET.
 */
export type Market = {
  country: string;
  currency: string;
  locale: string;
  name: string; // "the US"
  regions: [string, string][];
  regionLabel: string;
  postalLabel: string;
  postalPattern: RegExp;
  postalError: string;
  phoneCode: string; // country calling code
  phoneLabel: string;
  phoneError: string;
  localFilterLabel: string; // what "only stores shipping from this country" is called
  payMethods: string; // how buyers usually pay on store checkouts there
  hasCod: boolean; // Cash on Delivery is common
  examples: string[];
};

const MARKETS: Record<string, Market> = {
  US: {
    country: "US",
    currency: "USD",
    locale: "en-US",
    name: "the US",
    regions: US_REGIONS,
    regionLabel: "State",
    postalLabel: "ZIP code",
    postalPattern: /^\d{5}(-\d{4})?$/,
    postalError: "ZIP code must be 5 digits (or ZIP+4)",
    phoneCode: "+1",
    phoneLabel: "Mobile (10 digits)",
    phoneError: "Enter a 10-digit US phone number",
    localFilterLabel: "US-based stores only",
    payMethods: "cards, Shop Pay, PayPal and the other methods the store offers",
    hasCod: false,
    examples: [
      "Specialty coffee beans under $25 from US roasters",
      "A linen shirt for men, size M, under $80",
      "Gift ideas for a home cook under $50",
    ],
  },
  IN: {
    country: "IN",
    currency: "INR",
    locale: "en-IN",
    name: "India",
    regions: IN_REGIONS,
    regionLabel: "State",
    postalLabel: "Pincode",
    postalPattern: /^\d{6}$/,
    postalError: "Pincode must be 6 digits",
    phoneCode: "+91",
    phoneLabel: "Mobile (10 digits)",
    phoneError: "Enter a 10-digit Indian mobile number",
    localFilterLabel: "Indian brands only",
    payMethods: "UPI, cards or COD as the store offers",
    hasCod: true,
    examples: [
      "Specialty coffee beans under ₹800 from Indian brands",
      "A linen shirt for men, size M, under ₹2,500",
      "Gift ideas for a home cook under ₹1,500",
    ],
  },
};

const code = (process.env.NEXT_PUBLIC_MARKET ?? "US").toUpperCase();
export const market: Market = MARKETS[code] ?? MARKETS.US;

/** A phone number as the store wants it: +<country code><10 digits>, or null if it doesn't look valid. */
export function normalizePhone(input: string): string | null {
  const cc = market.phoneCode; // e.g. "+1"
  let d = input.replace(/[^\d+]/g, "");
  if (d.startsWith(cc)) d = d.slice(cc.length);
  else if (d.startsWith("+")) return null; // another country's number
  else if (d.length === 10 + cc.length - 1 && d.startsWith(cc.slice(1))) d = d.slice(cc.length - 1); // 1 212… or 91 98…
  return /^\d{10}$/.test(d) ? cc + d : null;
}
