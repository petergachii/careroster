import { describe, expect, it } from "vitest";
import {
  can,
  canAny,
  isPermission,
  PERMISSIONS,
  toPermissions,
} from "./permissions";

describe("permissions", () => {
  it("can() only allows what the holder's permission list grants", () => {
    const coordinator = {
      permissions: ["shifts.manage", "shifts.allocate"] as const,
    };
    expect(can(coordinator, "shifts.manage")).toBe(true);
    expect(can(coordinator, "shifts.allocate")).toBe(true);
    expect(can(coordinator, "users.manage")).toBe(false);
    expect(can({ permissions: [] }, "shifts.view_all")).toBe(false);
  });

  it("denies everything without a holder", () => {
    for (const p of PERMISSIONS) {
      expect(can(null, p)).toBe(false);
      expect(can(undefined, p)).toBe(false);
    }
  });

  it("canAny() needs at least one match", () => {
    expect(
      canAny({ permissions: ["notes.review"] }, [
        "notes.view_all",
        "notes.review",
      ]),
    ).toBe(true);
    expect(canAny({ permissions: ["notes.review"] }, ["users.manage"])).toBe(
      false,
    );
    expect(canAny({ permissions: ["notes.review"] }, [])).toBe(false);
  });

  it("drops unknown keys coming from the database", () => {
    expect(toPermissions(["shifts.manage", "future.thing", 3, null])).toEqual([
      "shifts.manage",
    ]);
    expect(toPermissions(null)).toEqual([]);
    expect(isPermission("reports.view")).toBe(false);
  });

  it("has no duplicate keys", () => {
    expect(new Set(PERMISSIONS).size).toBe(PERMISSIONS.length);
  });
});
