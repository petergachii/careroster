import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "./permissions";
import { ROLE_TEMPLATES, templateByKey } from "./role-templates";

describe("role templates", () => {
  it("only use permissions that exist", () => {
    for (const t of ROLE_TEMPLATES) for (const k of t.permissions) expect(PERMISSIONS).toContain(k);
  });

  it("never include role management, so only the organisation superadmin defines roles", () => {
    for (const t of ROLE_TEMPLATES) expect(t.permissions).not.toContain("roles.manage");
  });

  it("use the manager workspace and have no duplicates", () => {
    for (const t of ROLE_TEMPLATES) {
      expect(t.base).toBe("coordinator");
      expect(new Set(t.permissions).size).toBe(t.permissions.length);
    }
  });

  it("are found by key and nothing else", () => {
    expect(templateByKey("house_manager")?.name).toBe("House manager");
    expect(templateByKey("platform_superadmin")).toBeNull();
  });

  it("keep house managers operational: no user, settings or organisation control", () => {
    const hm = templateByKey("house_manager")!.permissions;
    for (const k of ["users.manage", "settings.manage", "organisation.update", "employees.manage"] as const) expect(hm).not.toContain(k);
  });
});
