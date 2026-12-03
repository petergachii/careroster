/**
 * Signed-in journeys. These need a STAGING deployment and two test accounts in
 * the same organisation (an administrator and a support worker linked to an
 * employee record). They are skipped unless these variables are set:
 *
 *   E2E_BASE_URL            e.g. https://careroster-git-<branch>.vercel.app (pointing at staging Supabase)
 *   E2E_ADMIN_EMAIL / E2E_ADMIN_PASSWORD
 *   E2E_WORKER_EMAIL / E2E_WORKER_PASSWORD
 *
 * Do not run against production: the tests only read, but accounts and
 * sign-ins are real.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const env = process.env;
const ready = Boolean(env.E2E_BASE_URL && env.E2E_ADMIN_EMAIL && env.E2E_ADMIN_PASSWORD && env.E2E_WORKER_EMAIL && env.E2E_WORKER_PASSWORD);
test.skip(!ready, "Set E2E_BASE_URL and the E2E_* account variables to run signed-in journeys (staging only).");

async function signIn(page: Page, email: string, password: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(page.getByRole("heading", { name: /^Welcome/ })).toBeVisible();
}

async function checkPage(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("main")).toBeVisible();
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa"]).exclude(".fc").analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${path} ${v.id}: ${v.help}`)).toEqual([]);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `${path} scrolls sideways`).toBeLessThanOrEqual(1);
}

test("administrator can open every main area", async ({ page }) => {
  await signIn(page, env.E2E_ADMIN_EMAIL!, env.E2E_ADMIN_PASSWORD!);
  for (const path of ["/dashboard", "/roster", "/participants", "/employees", "/availability", "/notifications", "/profile", "/settings", "/settings/users", "/settings/support-types", "/settings/locations"]) {
    await checkPage(page, path);
  }
});

test("administrator can start a new shift from the roster", async ({ page }) => {
  await signIn(page, env.E2E_ADMIN_EMAIL!, env.E2E_ADMIN_PASSWORD!);
  await page.goto("/roster/shifts/new");
  await expect(page.getByRole("heading", { name: /new shift/i })).toBeVisible();
});

test("support worker sees their own areas and not management pages", async ({ page }) => {
  await signIn(page, env.E2E_WORKER_EMAIL!, env.E2E_WORKER_PASSWORD!);
  for (const path of ["/dashboard", "/my-shifts", "/availability", "/notifications", "/profile"]) {
    await checkPage(page, path);
  }
  // Phones get the bottom tab bar.
  if ((page.viewportSize()?.width ?? 1200) < 768) await expect(page.getByRole("navigation", { name: "Quick navigation" })).toBeVisible();
  // Management pages send workers back to their dashboard.
  await page.goto("/employees");
  await expect(page).toHaveURL(/\/dashboard/);
});
