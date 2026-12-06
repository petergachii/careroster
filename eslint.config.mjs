import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";
import { createRequire } from "node:module";

// eslint-config-next bundles eslint-plugin-jsx-a11y and registers it; load the
// same copy to read its recommended rule set.
const jsxA11y = createRequire(createRequire(import.meta.url).resolve("eslint-config-next"))("eslint-plugin-jsx-a11y");

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Full recommended accessibility rule set (Next only enables a few by default).
  { files: ["src/**/*.tsx"], rules: { ...jsxA11y.flatConfigs.recommended.rules } },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "playwright-report/**",
    "test-results/**",
    // PDF.js files copied from node_modules at build time (scripts/copy-pdfjs-assets.mjs)
    "public/pdfjs/**",
  ]),
]);

export default eslintConfig;
