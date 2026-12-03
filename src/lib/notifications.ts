import { can, type Role } from "@/lib/auth/permissions";

/** Where a notification should take the user, depending on their role. */
export function notificationHref(n: { entity_type: string | null; entity_id: string | null }, role: Role) {
  if (n.entity_type === "shift" && n.entity_id) {
    return can(role, "shifts.view_all") ? `/roster/shifts/${n.entity_id}` : `/my-shifts/${n.entity_id}`;
  }
  if (n.entity_type === "progress_note" && n.entity_id) return `/notes/${n.entity_id}`;
  return null;
}
