import { describe, expect, it } from "vitest";
import { checkNote } from "./writing-checks";

const sections = [
  { code: "presentation", label: "General presentation and mood", required: true },
  { code: "activities", label: "Activities completed", required: true },
  { code: "behaviours", label: "Behaviours of concern", required: false },
];

describe("writing checks", () => {
  it("flags missing required sections but not optional ones", () => {
    const f = checkNote({ presentation: "Smiled and chatted about the football on arrival." }, sections);
    expect(f).toEqual([{ section: "activities", kind: "missing", message: "Activities completed is required." }]);
  });

  it("flags vague and subjective wording with a suggestion", () => {
    const f = checkNote({ presentation: "Fine.", activities: "Went shopping as usual. Was aggressive at the checkout." }, sections);
    expect(f.map((x) => x.kind).sort()).toEqual(["short", "subjective", "vague", "vague"]);
  });

  it("is quiet for clear, objective notes", () => {
    const f = checkNote(
      { presentation: "Greeted me at the door, said they slept well.", activities: "Walked to the library and borrowed two books.", behaviours: "" },
      sections,
    );
    expect(f).toEqual([]);
  });
});
