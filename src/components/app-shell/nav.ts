import type { LucideIcon } from "lucide-react";
import { Bell, CalendarCheck, CalendarDays, CircleUser, Clock, FileBadge, FileText, House, LayoutDashboard, Settings, UserCog, UserRound, Users } from "lucide-react";
import type { Permission } from "@/lib/auth/permissions";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown only if the user's role has at least one of these (null = everyone). */
  permission: Permission[] | null;
  /** Modules appear in navigation once they're built — no placeholder screens. */
  stage: number;
};

/** Anyone holding one of these can open Settings; each section checks its own. */
export const SETTINGS_PERMISSIONS: Permission[] = ["organisation.update", "settings.manage", "checklists.manage", "users.manage", "roles.manage", "documents.configure", "audit.view", "data.import"];

export const CURRENT_STAGE = 5; // Phase 1 = stages 1–4; Phase 2 stage 1 = 5

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, permission: null, stage: 1 },
  { href: "/roster", label: "Roster", icon: CalendarDays, permission: ["shifts.view_all"], stage: 3 },
  { href: "/my-shifts", label: "My shifts", icon: CalendarCheck, permission: ["shifts.respond"], stage: 4 },
  { href: "/notes", label: "Progress notes", icon: FileText, permission: null, stage: 5 },
  { href: "/houses", label: "Houses", icon: House, permission: ["shifts.view_all", "employees.view", "houses.manage"], stage: 5 },
  { href: "/participants", label: "Participants", icon: UserRound, permission: ["participants.view"], stage: 2 },
  { href: "/employees", label: "Employees", icon: Users, permission: ["employees.view"], stage: 2 },
  { href: "/documents", label: "Document expiry", icon: FileBadge, permission: ["documents.view"], stage: 5 },
  { href: "/availability", label: "Availability", icon: Clock, permission: null, stage: 3 },
  { href: "/notifications", label: "Notifications", icon: Bell, permission: null, stage: 4 },
  { href: "/profile", label: "My profile", icon: CircleUser, permission: null, stage: 5 },
  { href: "/settings/users", label: "Users & permissions", icon: UserCog, permission: ["users.manage", "roles.manage"], stage: 2 },
  { href: "/settings", label: "Settings", icon: Settings, permission: SETTINGS_PERMISSIONS, stage: 2 },
];

/** Bottom tab bar for support workers on phones: the five things they do every day. */
export const WORKER_TABS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/dashboard", label: "Home", icon: LayoutDashboard },
  { href: "/my-shifts", label: "Shifts", icon: CalendarCheck },
  { href: "/notes", label: "Notes", icon: FileText },
  { href: "/notifications", label: "Alerts", icon: Bell },
  { href: "/profile", label: "Profile", icon: CircleUser },
];
