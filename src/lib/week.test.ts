import { describe, expect, it } from "vitest";
import { addDays, mondayOf, weekDays } from "./week";

describe("week helpers", () => {
  it("finds the Monday of a week", () => {
    expect(mondayOf("2026-12-04")).toBe("2026-11-30"); // Friday
    expect(mondayOf("2026-12-06")).toBe("2026-11-30"); // Sunday belongs to the week before
    expect(mondayOf("2026-11-30")).toBe("2026-11-30");
  });
  it("adds days across months, years and daylight saving dates", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2030-10-05", 2)).toBe("2030-10-07");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
  });
  it("lists the seven days", () => {
    expect(weekDays("2026-11-30")).toEqual(["2026-11-30", "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
  });
});
