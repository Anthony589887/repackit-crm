import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // apify-client (or a transitive dep) loads modules via a dynamic require()
  // that Turbopack can't resolve when bundled into Server Components/Actions
  // ("Cannot find module as expression is too dynamic"). Opt it out of
  // bundling so it's required natively from node_modules at runtime. Fixes
  // both the LinkedIn import and the existing Instagram enrichment (same SDK).
  serverExternalPackages: ["apify-client"],
};

export default nextConfig;
