import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // apify-client (or a transitive dep) loads modules via a dynamic require()
  // that Turbopack can't resolve when bundled into Server Components/Actions
  // ("Cannot find module as expression is too dynamic"). Opt it out of
  // bundling so it's required natively from node_modules at runtime. Fixes
  // both the LinkedIn import and the existing Instagram enrichment (same SDK).
  serverExternalPackages: ["apify-client"],

  // apify-client's http_client does `await import('proxy-agent')` (a dynamic
  // specifier — see http_client.js initNode()), and proxy-agent in turn
  // statically pulls agent-base / lru-cache / debug / proxy-from-env and
  // *dynamically* imports the per-protocol sub-agents. @vercel/nft can't follow
  // dynamic specifiers, so it never copies proxy-agent (or its subtree) into the
  // serverless function → "Cannot find module 'proxy-agent'" at runtime on the
  // first Apify call. Force the whole subtree into every route's trace. (Vercel
  // sets no HTTP(S)_PROXY, so only the static deps actually load at runtime; the
  // sub-agents are included as belt-and-suspenders.)
  outputFileTracingIncludes: {
    "/*": [
      "./node_modules/proxy-agent/**",
      "./node_modules/agent-base/**",
      "./node_modules/lru-cache/**",
      "./node_modules/debug/**",
      "./node_modules/proxy-from-env/**",
      "./node_modules/http-proxy-agent/**",
      "./node_modules/https-proxy-agent/**",
      "./node_modules/socks-proxy-agent/**",
      "./node_modules/socks/**",
      "./node_modules/pac-proxy-agent/**",
      "./node_modules/get-uri/**",
      "./node_modules/pac-resolver/**",
      "./node_modules/degenerator/**",
    ],
  },
};

export default nextConfig;
