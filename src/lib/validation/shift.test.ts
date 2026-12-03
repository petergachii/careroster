import { describe, expect, it } from "vitest";
import { fromLocal, formatShiftTime, toLocalParts } from "@/lib/tz";
import { shiftHours, shiftSchema, toSavePayload } from "./shift";

const base = { title: "Morning routine", support_type_id: "4d6c7a8e-1f2b-4c3d-9e8f-0a1b2c3d4e5f", date: "2027-01-11", start_time: "07:00", end_time: "09:30" };

describe("shift validation", () => {
  it("accepts a simple shift and defaults to published, one worker, no repeat", () => {
    const s = shiftSchema.parse(base);
    expect(s).toMatchObject({ status: "open", required_workers: 1, repeat: "none" });
    expect(toSavePayload(s, null).recurrence).toBeNull();
  });
  it("needs weekdays and an end for weekly series", () => {
    expect(shiftSchema.safeParse({ ...base, repeat: "weekly" }).success).toBe(false);
    expect(shiftSchema.safeParse({ ...base, repeat: "weekly", by_weekday: [1], until: "2027-01-01" }).success).toBe(false); // before first date
    const s = shiftSchema.parse({ ...base, repeat: "weekly", by_weekday: ["1", "3"], until: "2027-03-01" });
    expect(toSavePayload(s, null).recurrence).toEqual({ frequency: "weekly", by_weekday: [1, 3], until: "2027-03-01", count: null });
  });
  it("never sends a recurrence when editing", () => {
    const s = shiftSchema.parse({ ...base, repeat: "daily", repeat_end: "count", count: "5" });
    expect(toSavePayload(s, "00000000-0000-4000-8000-000000000000").recurrence).toBeNull();
  });
  it("rejects identical start and finish", () => {
    expect(shiftSchema.safeParse({ ...base, end_time: "07:00" }).success).toBe(false);
  });
  it("computes hours, including overnight", () => {
    expect(shiftHours("07:00", "09:30")).toBe(2.5);
    expect(shiftHours("22:00", "07:00")).toBe(9);
  });
});

describe("time zones", () => {
  it("converts between instants and Melbourne wall-clock time across daylight saving", () => {
    // 10:00 AEDT (UTC+11) in January, 10:00 AEST (UTC+10) in July
    expect(fromLocal("2027-01-11T10:00:00", "Australia/Melbourne").toISOString()).toBe("2027-01-10T23:00:00.000Z");
    expect(fromLocal("2027-07-12T10:00:00", "Australia/Melbourne").toISOString()).toBe("2027-07-12T00:00:00.000Z");
    expect(toLocalParts("2027-01-10T23:00:00Z", "Australia/Melbourne")).toEqual({
      date: "2027-01-11",
      time: "10:00",
      floating: "2027-01-11T10:00:00",
    });
  });
  it("shows the same instant differently for organisations in different zones", () => {
    expect(toLocalParts("2027-01-10T23:00:00Z", "Australia/Perth").time).toBe("07:00");
  });
  it("labels overnight shifts with the finishing day", () => {
    const t = formatShiftTime("2027-01-11T11:00:00Z", "2027-01-11T20:00:00Z", "Australia/Sydney");
    expect(t.range).toBe("10:00 pm – Tue 12 Jan, 7:00 am");
  });
});
