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
});
