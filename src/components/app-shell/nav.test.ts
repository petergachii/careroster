import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { NAV, activeGroupId, activeHref, navLeaves, visibleNav } from "./nav";

const ADMIN = PERMISSIONS.filter((p) => p !== "shifts.respond");
const COORDINATOR = [
  "shifts.view_all", "shifts.manage", "shifts.allocate", "participants.view", "participants.manage", "participants.view_sensitive",
  "employees.view", "availability.view_all", "leave.approve", "attendance.view_all", "attendance.manage", "checklists.view_results",
  "notes.view_all", "notes.review",
];
const WORKER = ["shifts.respond", "availability.manage_own"];

const labels = (perms: readonly string[]) =>
  visibleNav(perms).map((e) => (e.kind === "link" ? e.label : `${e.label}: ${e.children.map((c) => c.label).join(", ")}`));

describe("sidebar structure", () => {
  it("follows the approved hierarchy for administrators", () => {
    expect(labels(ADMIN)).toEqual([
      "Dashboard",
      "Roster",
      "Cover needed",
      "Houses: All houses, Participants, Progress notes, Incidents, Complaints, Feedback",
      "Workforce: Employees, Policies, Leave & availability, Staff documents",
      "My profile",
      "Settings: Organisation, Users & permissions, Roles, Sign-in security, Support types, Checklists, Progress note settings, Locations, Rostering alerts, Document categories, Migration Centre, Platform support access",
    ]);
  });

  it("shows coordinators their operational modules and no settings", () => {
    expect(labels(COORDINATOR)).toEqual([
      "Dashboard",
      "Roster",
      "Cover needed",
      "Houses: All houses, Participants, Progress notes, Incidents, Complaints, Feedback",
      "Workforce: Employees, Policies, Leave & availability",
      "My profile",
    ]);
  });

  it("shows support workers only what they can use", () => {
    expect(labels(WORKER)).toEqual([
      "Dashboard",
      "My shifts",
      "Houses: Progress notes, Incidents, Complaints, Feedback",
      "Workforce: Policies, Leave & availability",
      "My profile",
    ]);
  });

  it("no longer lists Notifications in the sidebar (the bell is the entry point)", () => {
    expect(navLeaves(NAV).some((l) => l.href === "/notifications")).toBe(false);
  });

  it("keeps every destination that was in the old sidebar", () => {
    const hrefs = navLeaves(NAV).map((l) => l.href);
    for (const old of ["/dashboard", "/roster", "/my-shifts", "/notes", "/houses", "/participants", "/employees", "/documents", "/availability", "/profile", "/settings/users", "/settings"]) {
      expect(hrefs).toContain(old);
    }
  });

  it("has a page for every destination, and marks unbuilt ones", () => {
    for (const leaf of navLeaves(NAV)) {
      const page = join(process.cwd(), "src/app/(app)", leaf.href, "page.tsx");
      expect(existsSync(page), `${leaf.href} has no page`).toBe(true);
    }
    expect(navLeaves(NAV).filter((l) => l.soon).map((l) => l.href)).toEqual(["/incidents", "/complaints", "/feedback", "/policies"]);
  });
});

describe("active item", () => {
  const nav = visibleNav(ADMIN);
  it("picks the most specific destination", () => {
    expect(activeHref(nav, "/settings/users")).toBe("/settings/users");
    expect(activeHref(nav, "/settings")).toBe("/settings");
    expect(activeHref(nav, "/settings/migration/abc")).toBe("/settings/migration");
  });
  it("keeps the parent group open for nested pages and direct links", () => {
    expect(activeGroupId(nav, "/employees/123/documents")).toBe("workforce");
    expect(activeGroupId(nav, "/participants/9/edit")).toBe("houses");
    expect(activeGroupId(nav, "/roster/shifts/new")).toBeNull();
    expect(activeHref(nav, "/roster/shifts/new")).toBe("/roster");
  });
  it("doesn't match a different route that shares a prefix", () => {
    expect(activeHref(nav, "/notes-archive")).toBeNull();
    expect(activeHref(nav, "/notifications")).toBeNull();
  });
});
