import { describe, expect, it } from "vitest";
import { isPasskeyError, routeForAssurance, type SecurityStatus } from "./assurance";

const status = (s: Partial<SecurityStatus>): SecurityStatus => ({
  has_passkey: false, passkeys: 0, has_totp: false, session_aal: "aal1", session_passkey_at: null,
  deadline: null, privileged_deadline: null, required_now: false, step_up_minutes: 15, step_up_required: false, ...s,
});

describe("routing before the app loads data", () => {
  it("asks anyone with a second factor to use it at sign-in", () => {
    expect(routeForAssurance({ currentLevel: "aal1", nextLevel: "aal2" }, status({}))).toBe("/verify");
  });
  it("lets a verified session through", () => {
    expect(routeForAssurance({ currentLevel: "aal2", nextLevel: "aal2" }, status({ has_passkey: true }))).toBeNull();
  });
  it("sends people without a passkey to set one up once it's required", () => {
    expect(routeForAssurance({ currentLevel: "aal1", nextLevel: "aal1" }, status({ required_now: true }))).toBe("/account/security");
  });
  it("sends people with a passkey but a TOTP session to verify with the passkey", () => {
    expect(routeForAssurance({ currentLevel: "aal2", nextLevel: "aal2" }, status({ required_now: true, has_passkey: true }))).toBe("/verify");
  });
  it("leaves everyone alone before any deadline", () => {
    expect(routeForAssurance({ currentLevel: "aal1", nextLevel: "aal1" }, status({ deadline: "2027-01-01T00:00:00Z" }))).toBeNull();
  });
  it("recognises the database's passkey errors and nothing else", () => {
    expect(isPasskeyError({ code: "STEP_UP_REQUIRED" })).toBe("STEP_UP_REQUIRED");
    expect(isPasskeyError({ code: "PASSKEY_REQUIRED" })).toBe("PASSKEY_REQUIRED");
    expect(isPasskeyError({ code: "42501" })).toBeNull();
    expect(isPasskeyError(null)).toBeNull();
  });
});
