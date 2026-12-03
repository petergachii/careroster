"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { CalendarHeart, Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { canAny, type Permission } from "@/lib/auth/permissions";
import { CURRENT_STAGE, NAV_ITEMS } from "./nav";

export function Sidebar({
  permissions,
  organisationName,
  logoUrl,
}: {
  permissions: Permission[];
  organisationName: string;
  logoUrl: string | null;
}) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const items = NAV_ITEMS.filter(
    (i) => i.stage <= CURRENT_STAGE && (i.permission === null || canAny({ permissions }, i.permission)),
  );

  const nav = (
    <nav aria-label="Main" className="grid gap-1 p-3">
      {items.map(({ href, label, icon: Icon }) => {
        const active =
          pathname === href ||
          (pathname.startsWith(`${href}/`) && !items.some((o) => o.href !== href && o.href.startsWith(href) && pathname.startsWith(o.href)));
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            onClick={() => setOpen(false)}
            className={cn(
              "flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-muted transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground",
              active && "bg-sidebar-accent text-sidebar-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden />
            {label}
          </Link>
        );
      })}
    </nav>
  );

  const brand = (
    <div className="flex h-14 items-center gap-2 border-b border-white/10 px-5 font-semibold">
      <CalendarHeart className="size-5" aria-hidden />
      <span>CareRoster</span>
    </div>
  );

  return (
    <>
      <aside className="hidden w-60 shrink-0 flex-col bg-sidebar text-sidebar-foreground md:flex">
        {brand}
        {nav}
        <div className="mt-auto flex items-center gap-3 border-t border-white/10 px-5 py-4 text-xs text-sidebar-muted">
          {logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt="" className="size-8 shrink-0 rounded bg-white object-contain p-0.5" />
          )}
          <span className="truncate">{organisationName}</span>
          <span className="ml-auto shrink-0 tabular-nums opacity-70" title="CareRoster version">v{process.env.NEXT_PUBLIC_APP_VERSION}</span>
        </div>
      </aside>

      {/* Mobile */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="fixed top-3 left-3 z-40 rounded-md p-2 text-foreground md:hidden"
        aria-label="Open navigation"
      >
        <Menu className="size-5" />
      </button>
      {open && (
        <div className="fixed inset-0 z-50 md:hidden">
          <div className="absolute inset-0 bg-black/40" onClick={() => setOpen(false)} aria-hidden />
          <aside className="relative flex h-full w-64 flex-col bg-sidebar text-sidebar-foreground shadow-xl">
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="absolute top-3 right-3 rounded-md p-1.5"
              aria-label="Close navigation"
            >
              <X className="size-5" />
            </button>
            {brand}
            {nav}
          </aside>
        </div>
      )}
    </>
  );
}
