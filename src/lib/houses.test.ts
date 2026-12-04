import { describe, expect, it } from "vitest";
import { coverageGaps, daysLabel, groupAssignments, type CoverageSlot } from "./houses";

describe("groupAssignments", () => {
  const a = (starts_on: string, ends_on: string | null, team_role = "member", assignment_type = "regular") =>
    ({ starts_on, ends_on, team_role, assignment_type }) as const;
  it("splits current, upcoming and past and puts managers first", () => {
    const rows = [
      a("2026-01-01", null, "member", "relief"),
      a("2026-01-01", "2026-12-31", "house_manager", "permanent"),
      a("2027-02-01", null),
      a("2025-01-01", "2025-06-30"),
      a("2026-12-04", "2026-12-04", "team_leader"),
    ];
    const g = groupAssignments(rows as never, "2026-12-04");
    expect(g.current.map((x) => x.team_role)).toEqual(["house_manager", "team_leader", "member"]);
    expect(g.upcoming).toHaveLength(1);
    expect(g.past).toHaveLength(1);
  });
});

describe("daysLabel", () => {
  it("summarises days", () => {
    expect(daysLabel([0, 1, 2, 3, 4, 5, 6])).toBe("Every day");
    expect(daysLabel([5, 4, 3, 2, 1])).toBe("Mon–Fri");
    expect(daysLabel([6, 0])).toBe("Sat, Sun");
    expect(daysLabel([0, 1, 3])).toBe("Mon, Wed, Sun");
  });
});

describe("coverageGaps", () => {
  it("counts windows short of staff", () => {
    const s = (required: number, confirmed: number) => ({ required, confirmed }) as CoverageSlot;
    expect(coverageGaps([s(2, 2), s(2, 1), s(1, 0)])).toEqual({ gaps: [s(2, 1), s(1, 0)], short: 2, windows: 3 });
  });
});
