import type { NextConfig } from "next";
import pkg from "./package.json" with { type: "json" };
import { securityHeaders } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  // Shown in the app footer; see CHANGELOG.md for the numbering rule.
  env: { NEXT_PUBLIC_APP_VERSION: pkg.version },
  poweredByHeader: false,
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "", process.env.NODE_ENV === "development"),
      },
    ];
  },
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
