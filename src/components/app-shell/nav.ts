import type { LucideIcon } from "lucide-react";
import { Bell, CalendarCheck, CalendarDays, Clock, LayoutDashboard, Settings, UserCog, UserRound, Users } from "lucide-react";
import type { Permission } from "@/lib/auth/permissions";

export type NavItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown only if the user's role has this permission (null = everyone). */
  permission: Permission | null;
  /** Modules appear in navigation once they're built — no placeholder screens. */
  stage: 1 | 2 | 3 | 4;
};

export const CURRENT_STAGE = 4;

export const NAV_ITEMS: NavItem[] = [
  { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, permission: null, stage: 1 },
  { href: "/roster", label: "Roster", icon: CalendarDays, permission: "shifts.view_all", stage: 3 },
  { href: "/my-shifts", label: "My shifts", icon: CalendarCheck, permission: "shifts.respond", stage: 4 },
  { href: "/participants", label: "Participants", icon: UserRound, permission: "participants.view", stage: 2 },
  { href: "/employees", label: "Employees", icon: Users, permission: "employees.view", stage: 2 },
  { href: "/availability", label: "Availability", icon: Clock, permission: null, stage: 3 },
  { href: "/notifications", label: "Notifications", icon: Bell, permission: null, stage: 4 },
  { href: "/settings/users", label: "Users", icon: UserCog, permission: "users.manage", stage: 2 },
  { href: "/settings", label: "Settings", icon: Settings, permission: "organisation.update", stage: 2 },
];
