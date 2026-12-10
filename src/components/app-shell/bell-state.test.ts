import { describe, expect, it } from "vitest";
import { bellReducer, type BellState } from "./bell-state";

const start: BellState = { extra: 0, ring: 0 };

describe("notification bell", () => {
  it("doesn't animate for unread notifications that were already there", () => {
    expect(bellReducer(start, { type: "server-count" }).ring).toBe(0);
  });
  it("animates once for each new notification delivered live", () => {
    const one = bellReducer(start, { type: "live-insert", onNotificationsPage: false });
    expect(one).toEqual({ extra: 1, ring: 1 });
    expect(bellReducer(one, { type: "live-insert", onNotificationsPage: false })).toEqual({ extra: 2, ring: 2 });
  });
  it("doesn't animate while the notifications page is open, but still counts", () => {
    expect(bellReducer(start, { type: "live-insert", onNotificationsPage: true })).toEqual({ extra: 1, ring: 0 });
  });
  it("stops once the notifications have been viewed", () => {
    const rung = bellReducer(start, { type: "live-insert", onNotificationsPage: false });
    expect(bellReducer(rung, { type: "viewed" }).ring).toBe(0);
  });
  it("hands the count back to the server after a refresh", () => {
    const rung = bellReducer(start, { type: "live-insert", onNotificationsPage: false });
    expect(bellReducer(rung, { type: "server-count" })).toEqual({ extra: 0, ring: 1 });
  });
});
