import { beforeEach, describe, expect, it, vi } from "vitest";

// Audit F-05: a password change must end every other session.
const calls: string[] = [];
const auth = {
  updateUser: vi.fn(async () => {
    calls.push("updateUser");
    return { error: null as null | { code: string } };
  }),
  signOut: vi.fn(async (opts: { scope: string }) => {
    calls.push(`signOut:${opts.scope}`);
    return { error: null as null | Error };
  }),
};
const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
  calls.push(`rpc:${fn}:${String(args.p_kind)}`);
  return { error: null };
});

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth, rpc }) }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: async () => 0, waitMessage: () => "" }));
vi.mock("@/lib/site-url", () => ({ siteUrl: async () => "https://example.test" }));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));

function form(password: string, confirm = password) {
  const f = new FormData();
  f.set("password", password);
  f.set("confirm", confirm);
  return f;
}

beforeEach(() => {
  calls.length = 0;
  auth.updateUser.mockClear();
  auth.signOut.mockClear();
});

describe("resetPassword", () => {
  it("signs out every other session after the password changes, then records it", async () => {
    const { resetPassword } = await import("./actions");
    await expect(resetPassword({}, form("NewPassword123"))).rejects.toMatchObject({ to: "/dashboard" });
    expect(calls).toEqual(["updateUser", "signOut:others", "rpc:record_account_security_event:password_changed"]);
  });

  it("never signs anyone out when the password wasn't changed", async () => {
    auth.updateUser.mockResolvedValueOnce({ error: { code: "same_password" } });
    const { resetPassword } = await import("./actions");
    const out = await resetPassword({}, form("NewPassword123"));
    expect(out.error).toMatch(/haven't used before/);
    expect(auth.signOut).not.toHaveBeenCalled();
  });

  it("tells the person when other devices couldn't be signed out", async () => {
    auth.signOut.mockResolvedValueOnce({ error: new Error("network") });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { resetPassword } = await import("./actions");
    const out = await resetPassword({}, form("NewPassword123"));
    expect(out.error).toMatch(/couldn't sign out your other devices/);
  });
});
