"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { atLeastRole } from "./roles";
import type { PlatformRole } from "@/lib/platform-roles";
import { cn } from "@/lib/utils";

const ITEMS: { href: string; label: string; min: PlatformRole }[] = [
  { href: "/platform", label: "Overview", min: "platform_readonly_admin" },
  { href: "/platform/organisations", label: "Organisations", min: "platform_readonly_admin" },
  { href: "/platform/support", label: "Support access", min: "platform_support_admin" },
  { href: "/platform/admins", label: "Administrators", min: "platform_support_admin" },
  { href: "/platform/security", label: "Sign-in security", min: "platform_readonly_admin" },
  { href: "/platform/audit", label: "Audit log", min: "platform_readonly_admin" },
];

export function PlatformNav({ role }: { role: PlatformRole }) {
  const path = usePathname();
  return (
    <nav aria-label="Platform" className="mx-auto max-w-7xl overflow-x-auto px-2 sm:px-4">
      <ul className="flex gap-1">
        {ITEMS.filter((i) => atLeastRole(role, i.min)).map((i) => {
          const active = i.href === "/platform" ? path === i.href : path.startsWith(i.href);
          return (
            <li key={i.href}>
              <Link
                href={i.href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 items-center border-b-2 px-3 text-sm whitespace-nowrap",
                  active ? "border-sidebar-foreground font-medium" : "border-transparent text-sidebar-muted hover:text-sidebar-foreground",
                )}
              >
                {i.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
