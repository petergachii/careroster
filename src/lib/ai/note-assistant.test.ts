import { describe, expect, it } from "vitest";
import { acceptSuggestion, getNoteAssistant } from "./note-assistant";

describe("note assistant", () => {
  it("is honestly unavailable: no provider is connected and nothing can be requested", async () => {
    const a = getNoteAssistant();
    expect(a.status().available).toBe(false);
    await expect(a.suggest({ redactedText: "x", sectionLabel: "y", task: "grammar" })).rejects.toThrow(/not available/);
  });

  it("never replaces the worker's own text", () => {
    const r = acceptSuggestion("went shops, was good", { suggestion: "Went to the shops.", notes: [] });
    expect(r.original).toBe("went shops, was good");
    expect(r.proposed).toBe("Went to the shops.");
  });
});
