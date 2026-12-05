import { can, type PermissionHolder } from "@/lib/auth/permissions";

/** Where a notification should take the user, depending on what they can see. */
export function notificationHref(n: { entity_type: string | null; entity_id: string | null }, holder: PermissionHolder) {
  if (n.entity_type === "shift" && n.entity_id) {
    return can(holder, "shifts.view_all") ? `/roster/shifts/${n.entity_id}` : `/my-shifts/${n.entity_id}`;
  }
  if (n.entity_type === "progress_note" && n.entity_id) return `/notes/${n.entity_id}`;
  if (n.entity_type === "employee_document" && n.entity_id) return `/documents/${n.entity_id}`;
  if (n.entity_type === "platform_support") return "/settings/platform-access";
  return null;
}
