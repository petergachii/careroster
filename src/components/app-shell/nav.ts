import type { LucideIcon } from "lucide-react";
import {
  Bell,
  BellRing,
  BookOpen,
  Building2,
  CalendarCheck,
  CalendarDays,
  CircleUser,
  ClipboardCheck,
  Clock,
  DatabaseZap,
  FileBadge,
  FileText,
  House,
  KeyRound,
  LayoutDashboard,
  LifeBuoy,
  ListChecks,
  MapPin,
  MessageSquareHeart,
  MessageSquareWarning,
  Settings,
  ShieldAlert,
  ShieldCheck,
  UserCog,
  UserRound,
  Users,
} from "lucide-react";
import { canAny, type Permission } from "@/lib/auth/permissions";

/**
 * Navigation is generated from the signed-in person's permissions. Hiding an
 * item is never the security control: every page, action and database call
 * checks permissions again on its own.
 */

export type NavLeaf = {
  href: string;
  label: string;
  icon: LucideIcon;
  /** Shown if the role has at least one of these (null = everyone). */
  permission: Permission[] | null;
  /** A destination whose module isn't built yet: shown with a "Soon" tag, never with sample data. */
  soon?: boolean;
};

export type NavGroup = {
  id: string;
  label: string;
  icon: LucideIcon;
  children: NavLeaf[];
};

export type NavEntry = ({ kind: "link" } & NavLeaf) | ({ kind: "group" } & NavGroup);

/** Anyone holding one of these can open Settings; each section checks its own. */
export const SETTINGS_PERMISSIONS: Permission[] = ["organisation.update", "settings.manage", "checklists.manage", "users.manage", "roles.manage", "documents.configure", "audit.view", "data.import"];

/** Settings sections (also listed on the Settings page). */
export const SETTINGS_LINKS: NavLeaf[] = [
  { href: "/settings/users", label: "Users & permissions", icon: UserCog, permission: ["users.manage"] },
  { href: "/settings/roles", label: "Roles", icon: ShieldCheck, permission: ["roles.manage"] },
  { href: "/settings/security", label: "Sign-in security", icon: KeyRound, permission: ["users.manage"] },
  { href: "/settings/support-types", label: "Support types", icon: ListChecks, permission: ["settings.manage"] },
  { href: "/settings/checklists", label: "Checklists", icon: ClipboardCheck, permission: ["checklists.manage"] },
  { href: "/settings/notes", label: "Progress note settings", icon: FileText, permission: ["settings.manage"] },
  { href: "/settings/locations", label: "Locations", icon: MapPin, permission: ["settings.manage"] },
  { href: "/settings/rostering-alerts", label: "Rostering alerts", icon: BellRing, permission: ["settings.manage"] },
  { href: "/settings/documents", label: "Document categories", icon: FileBadge, permission: ["documents.configure"] },
  { href: "/settings/migration", label: "Migration Centre", icon: DatabaseZap, permission: ["data.import"] },
  { href: "/settings/platform-access", label: "Platform support access", icon: ShieldCheck, permission: ["audit.view", "users.manage"] },
];

export const NAV: NavEntry[] = [
  { kind: "link", href: "/dashboard", label: "Dashboard", icon: LayoutDashboard, permission: null },
  { kind: "link", href: "/roster", label: "Roster", icon: CalendarDays, permission: ["shifts.view_all"] },
  { kind: "link", href: "/roster/vacancies", label: "Cover needed", icon: LifeBuoy, permission: ["shifts.allocate"] },
  { kind: "link", href: "/my-shifts", label: "My shifts", icon: CalendarCheck, permission: ["shifts.respond"] },
  {
    kind: "group",
    id: "houses",
    label: "Houses",
    icon: House,
    children: [
      { href: "/houses", label: "All houses", icon: Building2, permission: ["shifts.view_all", "employees.view", "houses.manage"] },
      { href: "/participants", label: "Participants", icon: UserRound, permission: ["participants.view"] },
      { href: "/notes", label: "Progress notes", icon: FileText, permission: null },
      { href: "/incidents", label: "Incidents", icon: ShieldAlert, permission: null, soon: true },
      { href: "/complaints", label: "Complaints", icon: MessageSquareWarning, permission: null, soon: true },
      { href: "/feedback", label: "Feedback", icon: MessageSquareHeart, permission: null, soon: true },
    ],
  },
  {
    kind: "group",
    id: "workforce",
    label: "Workforce",
    icon: Users,
    children: [
      { href: "/employees", label: "Employees", icon: Users, permission: ["employees.view"] },
      { href: "/policies", label: "Policies", icon: BookOpen, permission: null, soon: true },
      { href: "/availability", label: "Leave & availability", icon: Clock, permission: null },
      { href: "/documents", label: "Staff documents", icon: FileBadge, permission: ["documents.view"] },
    ],
  },
  { kind: "link", href: "/profile", label: "My profile", icon: CircleUser, permission: null },
  {
    kind: "group",
    id: "settings",
    label: "Settings",
    icon: Settings,
    children: [{ href: "/settings", label: "Organisation", icon: Settings, permission: SETTINGS_PERMISSIONS }, ...SETTINGS_LINKS],
  },
];

const allowed = (permissions: readonly string[], leaf: NavLeaf) => leaf.permission === null || canAny({ permissions: permissions as Permission[] }, leaf.permission);

/** The navigation this person may see: links they're allowed, groups with at least one allowed child. */
export function visibleNav(permissions: readonly string[]): NavEntry[] {
  const out: NavEntry[] = [];
  for (const e of NAV) {
    if (e.kind === "link") {
      if (allowed(permissions, e)) out.push(e);
    } else {
      const children = e.children.filter((c) => allowed(permissions, c));
      if (children.length > 0) out.push({ ...e, children });
    }
  }
  return out;
}

/** Every destination in the given navigation, in order. */
export function navLeaves(entries: NavEntry[]): NavLeaf[] {
  return entries.flatMap((e) => (e.kind === "link" ? [e] : e.children));
}

/**
 * The destination that matches the current path: the longest href that equals
 * the path or is a parent of it, so /settings/users highlights "Users &
 * permissions", not "Organisation", and nested pages keep their parent active.
 */
export function activeHref(entries: NavEntry[], pathname: string): string | null {
  let best: string | null = null;
  for (const { href } of navLeaves(entries)) {
    if ((pathname === href || pathname.startsWith(`${href}/`)) && (!best || href.length > best.length)) best = href;
  }
  return best;
}

/** The group containing the active destination, if any. */
export function activeGroupId(entries: NavEntry[], pathname: string): string | null {
  const href = activeHref(entries, pathname);
  if (!href) return null;
  for (const e of entries) if (e.kind === "group" && e.children.some((c) => c.href === href)) return e.id;
  return null;
}

/** Bottom tab bar for support workers on phones: the five things they do every day. */
export const WORKER_TABS: { href: string; label: string; icon: LucideIcon }[] = [
  { href: "/dashboard", label: "Home", icon: LayoutDashboard },
  { href: "/my-shifts", label: "Shifts", icon: CalendarCheck },
  { href: "/notes", label: "Notes", icon: FileText },
  { href: "/notifications", label: "Alerts", icon: Bell },
  { href: "/profile", label: "Profile", icon: CircleUser },
];
