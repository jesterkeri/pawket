import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  // the CoinGecko client and the tax engine are TypeScript source in the workspace
  transpilePackages: ["@pawket/coingecko", "@pawket/tax"],
  // no Next.js "N" dev badge on screen (Joshua, 7 Dec: recording the frontend); the Preview panel stays
  devIndicators: false,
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
