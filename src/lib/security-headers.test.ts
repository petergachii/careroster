import { describe, expect, it } from "vitest";
import { contentSecurityPolicy, securityHeaders } from "./security-headers";

const URL = "https://abcd.supabase.co";
const directive = (csp: string, name: string) => csp.split("; ").find((d) => d.startsWith(name + " "));

describe("security headers", () => {
  it("blocks framing, plugins, base hijacking and off-site form posts", () => {
    const csp = contentSecurityPolicy(URL);
    expect(directive(csp, "frame-ancestors")).toBe("frame-ancestors 'none'");
    expect(directive(csp, "object-src")).toBe("object-src 'none'");
    expect(directive(csp, "base-uri")).toBe("base-uri 'self'");
    expect(directive(csp, "form-action")).toBe("form-action 'self'");
    expect(csp).toContain("upgrade-insecure-requests");
    expect(contentSecurityPolicy("http://127.0.0.1:54321")).not.toContain("upgrade-insecure-requests");
  });

  it("only lets the page talk to this site and our Supabase project (https and realtime)", () => {
    const csp = contentSecurityPolicy(URL);
    expect(directive(csp, "connect-src")).toBe("connect-src 'self' https://abcd.supabase.co wss://abcd.supabase.co");
    expect(directive(csp, "img-src")).toBe("img-src 'self' data: blob: https://abcd.supabase.co");
  });

  it("never allows eval in production", () => {
    expect(directive(contentSecurityPolicy(URL), "script-src")).toBe("script-src 'self' 'unsafe-inline'");
    expect(directive(contentSecurityPolicy(URL, true), "script-src")).toContain("'unsafe-eval'");
  });

  it("copes with a missing or bad Supabase URL", () => {
    expect(directive(contentSecurityPolicy(""), "connect-src")).toBe("connect-src 'self'");
    expect(directive(contentSecurityPolicy("not a url"), "connect-src")).toBe("connect-src 'self'");
  });

  it("sends the other protective headers", () => {
    const h = Object.fromEntries(securityHeaders(URL).map((x) => [x.key, x.value]));
    expect(h["X-Frame-Options"]).toBe("DENY");
    expect(h["X-Content-Type-Options"]).toBe("nosniff");
    expect(h["Referrer-Policy"]).toBe("strict-origin-when-cross-origin");
    expect(h["Permissions-Policy"]).toContain("camera=()");
    expect(h["Permissions-Policy"]).toContain("geolocation=(self)");
    expect(h["Permissions-Policy"]).toContain("publickey-credentials-get=(self)");
  });
});
