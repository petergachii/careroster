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

test("sidebar groups expand, keep the current page open, and follow permissions", async ({ page }) => {
  await signIn(page, env.E2E_ADMIN_EMAIL!, env.E2E_ADMIN_PASSWORD!);
  const nav = page.getByRole("navigation", { name: "Main" });
  const narrow = (page.viewportSize()?.width ?? 1200) < 768;
  const openMenu = async () => {
    if (narrow) await page.getByRole("button", { name: "Open navigation" }).click();
  };

  // Every submenu item opens its existing page.
  const groups: Record<string, [string, RegExp][]> = {
    Houses: [["All houses", /\/houses$/], ["Participants", /\/participants$/], ["Progress notes", /\/notes$/], ["Incidents", /\/incidents$/], ["Complaints", /\/complaints$/], ["Feedback", /\/feedback$/]],
    Workforce: [["Employees", /\/employees$/], ["Policies", /\/policies$/], ["Leave & availability", /\/availability$/], ["Staff documents", /\/documents$/]],
    Settings: [["Users & permissions", /\/settings\/users$/], ["Organisation", /\/settings$/]],
  };
  for (const [group, items] of Object.entries(groups)) {
    for (const [label, url] of items) {
      await openMenu();
      const toggle = nav.getByRole("button", { name: group });
      if ((await toggle.getAttribute("aria-expanded")) !== "true") await toggle.click();
      await nav.getByRole("link", { name: new RegExp(`^${label.replace(/[&]/g, "\\$&")}`) }).click();
      await expect(page).toHaveURL(url);
      // After a refresh the group holding the page is still open and the item is marked current.
      await page.reload();
      await openMenu();
      await expect(nav.getByRole("button", { name: group })).toHaveAttribute("aria-expanded", "true");
      await expect(nav.getByRole("link", { name: new RegExp(`^${label.replace(/[&]/g, "\\$&")}`) })).toHaveAttribute("aria-current", "page");
      if (narrow) await page.keyboard.press("Escape");
    }
  }

  // Collapse and expand with the keyboard.
  await page.goto("/dashboard");
  await openMenu();
  const houses = nav.getByRole("button", { name: "Houses" });
  await houses.focus();
  await page.keyboard.press("Enter");
  await expect(houses).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("Enter");
  await expect(houses).toHaveAttribute("aria-expanded", "false");

  // Notifications live behind the bell, not in the sidebar.
  await expect(nav.getByRole("link", { name: "Notifications" })).toHaveCount(0);
  if (narrow) await page.keyboard.press("Escape");
  await page.getByRole("link", { name: /^Notifications, \d+ unread/ }).click();
  await expect(page).toHaveURL(/\/notifications$/);
});

test("support workers don't see management menus, and direct links stay protected", async ({ page }) => {
  await signIn(page, env.E2E_WORKER_EMAIL!, env.E2E_WORKER_PASSWORD!);
  if ((page.viewportSize()?.width ?? 1200) < 768) await page.getByRole("button", { name: "Open navigation" }).click();
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("button", { name: "Settings" })).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Employees" })).toHaveCount(0);
  await page.goto("/settings/users");
  await expect(page).not.toHaveURL(/\/settings\/users$/);
});
