import { describe, expect, it } from "vitest";
import { isPublicPath, proxyRedirect } from "./proxy";

describe("proxy routing", () => {
  it("sends signed-out visitors on protected pages to sign in", () => {
    expect(proxyRedirect(false, "/dashboard")).toBe("login");
    expect(proxyRedirect(false, "/invitations")).toBe("login");
  });

  it("never redirects away from sign-in pages for a token that only looks valid (prevents the /login <-> /dashboard loop)", () => {
    // A signed JWT can outlive its session (signed out on another device).
    // The pages check with the Auth server; the proxy must not bounce them back.
    for (const path of ["/login", "/signup", "/invite/abc", "/auth/confirm"]) {
      expect(proxyRedirect(true, path)).toBeNull();
      expect(proxyRedirect(false, path)).toBeNull();
    }
  });

  it("lets signed-in requests through to protected pages", () => {
    expect(proxyRedirect(true, "/dashboard")).toBeNull();
  });

  it("treats only the listed paths as public", () => {
    expect(isPublicPath("/")).toBe(true);
    expect(isPublicPath("/invite/x")).toBe(true);
    expect(isPublicPath("/invitations")).toBe(false);
    expect(isPublicPath("/loginx")).toBe(false);
  });
});
