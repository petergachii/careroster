import { describe, expect, it } from "vitest";
import {
  canGrant,
  groupByModule,
  type PermissionInfo,
  type RoleSummary,
} from "./role-utils";

const cat: PermissionInfo[] = [
  {
    key: "shifts.view_all",
    module: "Rostering",
    label: "",
    description: "",
    sensitive: false,
    selfService: false,
  },
  {
    key: "shifts.respond",
    module: "Rostering",
    label: "",
    description: "",
    sensitive: false,
    selfService: true,
  },
  {
    key: "users.manage",
    module: "Organisation",
    label: "",
    description: "",
    sensitive: true,
    selfService: false,
  },
];
const role = (over: Partial<RoleSummary>): RoleSummary => ({
  id: "r",
  name: "R",
  description: null,
  baseRole: "coordinator",
  systemKey: null,
  active: true,
  permissions: [],
  memberCount: 0,
  updatedAt: "",
  ...over,
});

describe("canGrant mirrors the database rule", () => {
  const me = { isAdministrator: false, permissions: ["users.manage" as const] };
  it("allows roles within the giver's own permissions, ignoring self-service ones", () => {
    expect(
      canGrant(
        me,
        role({ permissions: ["users.manage", "shifts.respond"] }),
        cat,
      ),
    ).toBe(true);
  });
  it("refuses roles with permissions the giver lacks", () => {
    expect(canGrant(me, role({ permissions: ["shifts.view_all"] }), cat)).toBe(
      false,
    );
  });
  it("only Administrators give the Administrator role; nobody gives a deactivated role", () => {
    expect(
      canGrant(
        me,
        role({ systemKey: "administrator", baseRole: "administrator" }),
        cat,
      ),
    ).toBe(false);
    expect(
      canGrant(
        { ...me, isAdministrator: true },
        role({ systemKey: "administrator" }),
        cat,
      ),
    ).toBe(true);
    expect(
      canGrant({ ...me, isAdministrator: true }, role({ active: false }), cat),
    ).toBe(false);
  });
});

it("groups permissions by module in catalogue order", () => {
  expect(
    groupByModule(cat).map((g) => [g.module, g.permissions.length]),
  ).toEqual([
    ["Rostering", 2],
    ["Organisation", 1],
  ]);
});
