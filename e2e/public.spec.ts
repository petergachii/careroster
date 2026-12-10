import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const PROTECTED = [
  "/platform/support",
  "/settings/platform-access",
  "/settings/migration",
  "/settings/migration/new",
  "/settings/migration/documents",
  "/platform",
  "/platform/organisations",
  "/platform/admins",
  "/platform/audit",
  "/platform/mfa",
  "/suspended","/dashboard", "/roster", "/participants", "/employees", "/my-shifts", "/notifications", "/profile", "/notes", "/settings/users", "/settings/checklists", "/settings/notes", "/settings/support-types", "/settings/locations", "/settings/roles", "/invitations", "/settings/documents", "/profile/documents", "/houses", "/houses/00000000-0000-0000-0000-000000000000", "/houses/00000000-0000-0000-0000-000000000000/roster", "/documents", "/employees/00000000-0000-0000-0000-000000000000/documents", "/documents/00000000-0000-0000-0000-000000000000/file", "/verify", "/account/security", "/settings/security", "/platform/security", "/incidents", "/complaints", "/feedback", "/policies"];

test.describe("signed-out visitors", () => {
  for (const path of PROTECTED) {
    test(`${path} redirects to sign in and keeps the destination`, async ({ page }) => {
      await page.goto(path);
      await expect(page).toHaveURL(/\/login\?/);
      expect(new URL(page.url()).searchParams.get("next")).toBe(path);
      await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    });
  }

  test("a document preview link can't be fetched without a session", async ({ request }) => {
    const res = await request.get("/documents/00000000-0000-0000-0000-000000000000/preview", { maxRedirects: 0 });
    expect([302, 303, 307, 308]).toContain(res.status());
    expect(res.headers()["location"]).toContain("/login");
  });

  test("PDF.js runs from CareRoster's own origin, without WebAssembly, under the normal policy", async ({ request }) => {
    const { version } = JSON.parse(readFileSync("node_modules/pdfjs-dist/package.json", "utf8")) as { version: string };
    const res = await request.get(`/pdfjs/${version}/pdf.worker.min.mjs`);
    expect(res.status()).toBe(200);
    expect(res.headers()["cache-control"]).toContain("immutable");
    expect(res.headers()["content-security-policy"]).not.toContain("wasm-unsafe-eval");
  });

  test("an import's rows can't be downloaded without a session", async ({ request }) => {
    const res = await request.get("/settings/migration/00000000-0000-0000-0000-000000000000/rows", { maxRedirects: 0 });
    expect([302, 303, 307, 308]).toContain(res.status());
    expect(res.headers()["location"]).toContain("/login");
  });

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

test.describe("invitation journey (signed out)", () => {
  // A real 64-character token format that does not exist: the server must
  // refuse it on its own, whatever the browser sends.
  const fake = "0".repeat(64);

  test("an unknown invitation link shows a clear message, not organisation set-up", async ({ page }) => {
    await page.goto(`/invite/${fake}`);
    await expect(page.getByText("This invitation link isn't valid.")).toBeVisible();
    await expect(page.getByRole("heading", { name: /set up your organisation/i })).toHaveCount(0);
  });

  test("signing up from an invitation keeps the invited email and the way back", async ({ page }) => {
    await page.goto(`/signup?next=${encodeURIComponent(`/invite/${fake}`)}&email=staff%40example.com`);
    const email = page.getByLabel("Work email");
    await expect(email).toHaveValue("staff@example.com");
    await expect(email).toHaveAttribute("readonly", "");
    await expect(page.getByText(/join your organisation as soon as your email is confirmed/i)).toBeVisible();
    await expect(page.locator('input[name="next"]')).toHaveValue(`/invite/${fake}`);
  });

  test("an email link that lands on the home page is finished at /auth/confirm, keeping the destination", async ({ page }) => {
    await page.goto(`/?code=not-a-real-code&next=${encodeURIComponent(`/invite/${fake}`)}`);
    await expect(page).toHaveURL(/\/login\?/);
    const url = new URL(page.url());
    expect(url.searchParams.get("error")).toBe("link_expired");
    expect(url.searchParams.get("next")).toBe(`/invite/${fake}`);
  });
});

// Security audit 10 Dec 2026, F-01. Browsers drop tab/CR/LF from URLs, so
// "/<tab>/evil.example" used to become "//evil.example" after sign-in.
const REDIRECT_PAYLOADS = ["/\t/evil.example", "/\n/evil.example", "/\r\n/evil.example", "/%09/evil.example", "/\\evil.example", "//evil.example", "https://evil.example"];

test.describe("redirect targets stay on CareRoster", () => {
  for (const payload of REDIRECT_PAYLOADS) {
    test(`an email link can't send people to another site (${JSON.stringify(payload)})`, async ({ request }) => {
      const res = await request.get(`/auth/confirm?token_hash=bogus&type=email&next=${encodeURIComponent(payload)}`, { maxRedirects: 0 });
      expect([302, 303, 307, 308]).toContain(res.status());
      const location = new URL(res.headers()["location"], "http://localhost");
      expect(location.pathname).toBe("/login");
      expect(location.host).not.toContain("evil");
      expect(location.searchParams.get("next")).toBe("/dashboard");
    });

    test(`the sign-in form carries only a safe destination (${JSON.stringify(payload)})`, async ({ page }) => {
      await page.goto(`/login?next=${encodeURIComponent(payload)}`);
      await expect(page.locator('input[name="next"]')).toHaveValue("/dashboard");
    });
  }

  test("a genuine destination is kept", async ({ page }) => {
    await page.goto(`/login?next=${encodeURIComponent("/invite/abc123")}`);
    await expect(page.locator('input[name="next"]')).toHaveValue("/invite/abc123");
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

test.describe("security headers (1.1.9)", () => {
  for (const path of ["/login", "/signup", "/dashboard"]) {
    test(`${path} is sent with protective headers`, async ({ request }) => {
      const res = await request.get(path, { maxRedirects: 0 });
      const h = res.headers();
      expect(h["x-frame-options"]).toBe("DENY");
      expect(h["x-content-type-options"]).toBe("nosniff");
      expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(h["content-security-policy"]).toContain("frame-ancestors 'none'");
      expect(h["content-security-policy"]).toContain("object-src 'none'");
      expect(h["content-security-policy"]).toContain("form-action 'self'");
      expect(h["x-powered-by"]).toBeUndefined();
    });
  }

  test("the sign-in page runs without Content-Security-Policy violations", async ({ page }) => {
    const violations: string[] = [];
    page.on("console", (m) => {
      if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text());
    });
    await page.goto("/login");
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
    await page.waitForLoadState("networkidle");
    expect(violations).toEqual([]);
  });
});
