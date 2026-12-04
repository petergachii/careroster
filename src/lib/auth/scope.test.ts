import { describe, expect, it } from "vitest";
import { coversScope, grantableLocations, scopeLabel } from "./scope";

const locs = [
  { id: "a", name: "House A" },
  { id: "b", name: "House B" },
  { id: "c", name: "Office" },
];

describe("scopeLabel", () => {
  it("describes organisation-wide access", () => expect(scopeLabel(null, locs)).toBe("All locations"));
  it("lists named locations in order", () => expect(scopeLabel(["b", "a"], locs)).toBe("House A, House B"));
  it("ignores unknown or inactive locations", () => expect(scopeLabel(["zzz"], locs)).toBe("No locations"));
});

describe("grantableLocations", () => {
  it("returns every location for organisation-wide managers", () => expect(grantableLocations(null, locs)).toHaveLength(3));
  it("limits location-limited managers to their own", () =>
    expect(grantableLocations(["c"], locs).map((l) => l.id)).toEqual(["c"]));
  it("gives nothing to a manager with no locations", () => expect(grantableLocations([], locs)).toEqual([]));
});

describe("coversScope", () => {
  it("organisation-wide covers anyone", () => expect(coversScope(null, ["a"])).toBe(true));
  it("limited never covers organisation-wide", () => expect(coversScope(["a", "b"], null)).toBe(false));
  it("covers a subset", () => expect(coversScope(["a", "b"], ["b"])).toBe(true));
  it("does not cover a location outside its own", () => expect(coversScope(["a"], ["a", "c"])).toBe(false));
});
