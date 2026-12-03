import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests.
 *
 * - Public tests (e2e/public.spec.ts) run against a local production build and
 *   never contact Supabase, so they run in CI with placeholder settings.
 * - Signed-in journeys (e2e/journeys.spec.ts) need a STAGING Supabase project and
 *   test accounts. They are skipped unless E2E_BASE_URL and the E2E_* account
 *   variables are set. Never point them at production: they create records.
 */
const external = process.env.E2E_BASE_URL;
const port = 3210;
const chromePath = process.env.PW_CHROME_PATH; // e.g. /usr/bin/google-chrome when Playwright's own browser can't be downloaded

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: {
    baseURL: external ?? `http://localhost:${port}`,
    trace: "retain-on-failure",
    launchOptions: chromePath ? { executablePath: chromePath } : undefined,
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"] } },
    { name: "mobile", use: { ...devices["Pixel 7"] } },
  ],
  webServer: external
    ? undefined
    : {
        command: `npx next start -p ${port}`,
        url: `http://localhost:${port}/login`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
