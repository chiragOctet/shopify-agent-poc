import { market } from "./market";

// Shopify sends money in ISO 4217 minor units ({amount: 45000, currency: "INR"} is ₹450).
const ZERO = new Set(["BIF", "CLP", "DJF", "GNF", "ISK", "JPY", "KMF", "KRW", "PYG", "RWF", "UGX", "VND", "VUV", "XAF", "XOF", "XPF"]);
const THREE = new Set(["BHD", "IQD", "JOD", "KWD", "LYD", "OMR", "TND"]);

export const digits = (currency: string) => (ZERO.has(currency) ? 0 : THREE.has(currency) ? 3 : 2);
export const toMajor = (minor: number, currency: string) => minor / 10 ** digits(currency);
export const toMinor = (major: number, currency: string) => Math.round(major * 10 ** digits(currency));

export function formatMoney(amount: number | undefined, currency: string) {
  if (amount === undefined || amount === null) return "";
  return new Intl.NumberFormat(market.locale, {
    style: "currency",
    currency,
    maximumFractionDigits: Number.isInteger(amount) ? 0 : 2,
  }).format(amount);
}
