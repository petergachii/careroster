import Link from "next/link";
import { cn } from "@/lib/utils";
import { can, type PermissionHolder } from "@/lib/auth/permissions";

/** Settings → Users & permissions: the two pages people move between. */
export function UsersTabs({ current, holder }: { current: "users" | "roles"; holder: PermissionHolder }) {
  const tabs = [
    { key: "users", href: "/settings/users", label: "Users and invitations", show: can(holder, "users.manage") },
    { key: "roles", href: "/settings/roles", label: "Roles and permissions", show: can(holder, "roles.manage") },
  ].filter((t) => t.show);
  if (tabs.length < 2) return null;
  return (
    <nav aria-label="Users and permissions" className="flex gap-1 border-b">
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={current === t.key ? "page" : undefined}
          className={cn(
            "-mb-px border-b-2 px-3 py-2 text-sm font-medium",
            current === t.key ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
          )}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
