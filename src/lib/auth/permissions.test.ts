import { describe, expect, it } from "vitest";
import { can, PERMISSIONS, ROLE_PERMISSIONS, ROLES } from "./permissions";

describe("role permissions", () => {
  it("only administrators can override conflicts, manage users/employees, or read audit logs", () => {
    for (const p of ["shifts.override_conflicts", "users.manage", "employees.manage", "audit.view", "organisation.update"] as const) {
      expect(can("administrator", p)).toBe(true);
      expect(can("coordinator", p)).toBe(false);
      expect(can("support_worker", p)).toBe(false);
    }
  });

  it("coordinators can roster but support workers cannot", () => {
    expect(can("coordinator", "shifts.manage")).toBe(true);
    expect(can("coordinator", "shifts.allocate")).toBe(true);
    expect(can("support_worker", "shifts.manage")).toBe(false);
    expect(can("support_worker", "shifts.allocate")).toBe(false);
    expect(can("support_worker", "participants.view_sensitive")).toBe(false);
  });

  it("support workers can respond to offers and manage their own availability", () => {
    expect(can("support_worker", "shifts.respond")).toBe(true);
    expect(can("support_worker", "availability.manage_own")).toBe(true);
  });

  it("denies everything without a role", () => {
    for (const p of PERMISSIONS) expect(can(null, p)).toBe(false);
  });

  it("every granted permission is a known permission", () => {
    for (const r of ROLES) for (const p of ROLE_PERMISSIONS[r]) expect(PERMISSIONS).toContain(p);
  });
});
