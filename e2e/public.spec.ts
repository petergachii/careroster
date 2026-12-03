import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const PROTECTED = ["/dashboard", "/roster", "/participants", "/employees", "/my-shifts", "/notifications", "/profile", "/notes", "/settings/users", "/settings/checklists", "/settings/notes", "/settings/support-types", "/settings/locations", "/settings/roles"];

test.describe("signed-out visitors", () => {
  for (const path of PROTECTED) {
    test(`${path} redirects to sign in and keeps the destination`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login\?/);
      expect(new URL(page.url()).searchParams.get("next")).toBe(path);
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    });
  }

  test("the calendar feed is not readable without a session", async ({ request }) => {
    const res = await request.get("/roster/events?start=2026-01-01&end=2026-01-08", { maxRedirects: 0 });
    expect([302, 303, 307, 308]).toContain(res.status());
    expect(res.headers()["location"]).toContain("/login");
  });

  test("unknown pages show a not-found message", async ({ page }) => {
    const res = await page.goto("/login/does-not-exist");
    expect(res?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
  });
});

test.describe("authentication forms", () => {
  test("sign-up rejects a weak password before contacting the server", async ({ page }) => {
    await page.goto("/signup");
    await page.getByLabel("Full name").fill("Test Person");
    await page.getByLabel("Work email").fill("test@example.com");
    await page.getByLabel("Password").fill("short");
    await page.getByRole("button", { name: /create account/i }).click();
    await expect(page.getByText(/at least 10 characters/i).first()).toBeVisible();
  });

  test("sign-in links to password reset and sign-up", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("link", { name: "Forgot password?" }).click();
    await expect(page).toHaveURL(/\/forgot-password$/);
    await page.goto("/login");
    await page.getByRole("link", { name: "Create an account" }).click();
    await expect(page).toHaveURL(/\/signup$/);
  });
});

test.describe("accessibility and layout", () => {
  for (const path of ["/login", "/signup", "/forgot-password"]) {
    test(`${path} has no serious accessibility violations`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
      const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
      expect(serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
    });

    test(`${path} does not scroll sideways`, async ({ page }) => {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }

  test("sign-in form can be completed with the keyboard", async ({ page }) => {
    await page.goto("/login");
    await page.waitForLoadState("networkidle"); // let the form hydrate before typing
    await page.getByLabel("Email").focus();
    await page.keyboard.type("a@example.com");
    await page.keyboard.press("Tab");
    await expect(page.getByLabel("Password")).toBeFocused();
  });
});
