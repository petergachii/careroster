import { describe, expect, it } from "vitest";
import { isSensitivePath } from "./security-banner";
import { hasPrivilegedPermission } from "@/lib/auth/permissions";

describe("where the passkey confirmation prompt appears", () => {
  it("covers settings, documents and employee document review", () => {
    for (const p of ["/settings", "/settings/users", "/documents", "/employees/abc/documents"]) expect(isSensitivePath(p)).toBe(true);
    for (const p of ["/dashboard", "/roster", "/employees/abc", "/my-shifts", null]) expect(isSensitivePath(p)).toBe(false);
  });
  it("recognises privileged permissions", () => {
    expect(hasPrivilegedPermission(["shifts.view", "users.manage"])).toBe(true);
    expect(hasPrivilegedPermission(["shifts.view", "notes.create"])).toBe(false);
  });
});
