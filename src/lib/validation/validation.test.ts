import { describe, expect, it } from "vitest";
import { isValidAbn, organisationSchema } from "./organisation";
import { safeNextPath, signUpSchema } from "./auth";

describe("ABN validation", () => {
  it("accepts valid ABNs, with or without spaces", () => {
    expect(isValidAbn("51824753556")).toBe(true); // ATO's published example
    expect(isValidAbn("51 824 753 556")).toBe(true);
  });
  it("rejects bad checksums and wrong lengths", () => {
    expect(isValidAbn("51824753557")).toBe(false);
    expect(isValidAbn("1234567890")).toBe(false);
    expect(isValidAbn("abcdefghijk")).toBe(false);
  });
});

describe("organisation schema", () => {
  const valid = {
    legal_name: "Example Care Pty Ltd",
    abn: "51 824 753 556",
    business_email: "hello@example.com.au",
    phone: "(03) 9876 5432",
    address_line1: "1 Example St",
    suburb: "Dandenong",
    state: "VIC",
    postcode: "3175",
    timezone: "Australia/Melbourne",
  };
  it("normalises ABN and phone", () => {
    const out = organisationSchema.parse(valid);
    expect(out.abn).toBe("51824753556");
    expect(out.phone).toBe("0398765432");
  });
  it("rejects non-Australian states and unknown time zones", () => {
    expect(organisationSchema.safeParse({ ...valid, state: "CA" }).success).toBe(false);
    expect(organisationSchema.safeParse({ ...valid, timezone: "America/New_York" }).success).toBe(false);
  });
});

describe("auth validation", () => {
  it("requires a reasonably strong password", () => {
    const base = { full_name: "Jo Citizen", email: "jo@example.com" };
    expect(signUpSchema.safeParse({ ...base, password: "short1" }).success).toBe(false);
    expect(signUpSchema.safeParse({ ...base, password: "onlyletterslong" }).success).toBe(false);
    expect(signUpSchema.safeParse({ ...base, password: "letters-and-1-number" }).success).toBe(true);
  });
  it("blocks open redirects", () => {
    expect(safeNextPath("/roster")).toBe("/roster");
    expect(safeNextPath("https://evil.example")).toBe("/dashboard");
    expect(safeNextPath("//evil.example")).toBe("/dashboard");
    expect(safeNextPath("/\\evil.example")).toBe("/dashboard");
    expect(safeNextPath(undefined)).toBe("/dashboard");
  });

  // Security audit 10 Dec 2026, F-01: browsers strip tab/CR/LF, so these
  // used to resolve to https://evil.example/.
  it.each([
    "/\t/evil.example",
    "/\n/evil.example",
    "/\r\n/evil.example",
    "/\r/evil.example",
    "\t//evil.example",
    "/%09/evil.example",
    "/%0a/evil.example",
    "/%0D%0A/evil.example",
    "/%2F/evil.example",
    "/%2f%2fevil.example",
    "/%5Cevil.example",
    "/\\/evil.example",
    "/\u0000/evil.example",
    "/\u007f/evil.example",
    "https://evil.example/dashboard",
    "javascript:alert(1)",
    "/%E0%A4%A", // malformed escape
    "",
  ])("refuses %j", (payload) => {
    const out = safeNextPath(payload);
    expect(out).toBe("/dashboard");
    expect(new URL(out, "https://careroster-black.vercel.app").origin).toBe("https://careroster-black.vercel.app");
  });

  it("keeps ordinary paths, queries and fragments", () => {
    expect(safeNextPath("/invite/abc123")).toBe("/invite/abc123");
    expect(safeNextPath("/documents/1/preview?refresh=1#top")).toBe("/documents/1/preview?refresh=1#top");
    expect(safeNextPath("/settings/users?q=jo%20ann")).toBe("/settings/users?q=jo%20ann");
    expect(safeNextPath("/a/../roster")).toBe("/roster");
    expect(safeNextPath(42, "/onboarding")).toBe("/onboarding");
  });
});
