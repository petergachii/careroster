import { describe, expect, it } from "vitest";
import { ago, describeVacancyEvent } from "./vacancy-format";

describe("vacancy formatting", () => {
  const now = new Date("2026-12-17T10:00:00Z");
  it("says how long ago", () => {
    expect(ago(null, now)).toBeNull();
    expect(ago("2026-12-17T09:59:50Z", now)).toBe("just now");
    expect(ago("2026-12-17T09:48:00Z", now)).toBe("12 min ago");
    expect(ago("2026-12-17T07:00:00Z", now)).toBe("3 h ago");
    expect(ago("2026-12-14T10:00:00Z", now)).toBe("3 days ago");
  });
  it("describes the escalation history in plain words", () => {
    expect(describeVacancyEvent({ kind: "notified", tier: 1, recipients: 1 })).toBe("Alerted primary contacts (1 person)");
    expect(describeVacancyEvent({ kind: "notified", tier: 0, recipients: 3 })).toBe("Alerted everyone who can allocate here (3 people)");
    expect(describeVacancyEvent({ kind: "escalated", tier: 4, recipients: 2 })).toBe("No response: escalated to management contacts (2 people)");
    expect(describeVacancyEvent({ kind: "repeated", tier: 4, recipients: 1 })).toMatch(/reminded management/);
  });
});
