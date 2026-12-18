import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // The market (see src/lib/market.ts) is needed in the browser too.
  env: { NEXT_PUBLIC_MARKET: process.env.SHOPIFY_COUNTRY ?? "US" },
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
