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
      {
        // PDF.js worker and data, copied per version by scripts/copy-pdfjs-assets.mjs.
        source: "/pdfjs/:path*",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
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
