"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { CalendarHeart, ChevronRight, Menu, X } from "lucide-react";
import { cn } from "@/lib/utils";
import type { Permission } from "@/lib/auth/permissions";
import { activeGroupId, activeHref, visibleNav, type NavEntry, type NavLeaf } from "./nav";

const STORAGE_KEY = "careroster.nav.open";

function readOpen(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const v = raw ? (JSON.parse(raw) as unknown) : null;
    return v && typeof v === "object" ? (v as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function writeOpen(v: Record<string, boolean>) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(v));
  } catch {
    // Storage can be unavailable (private mode); the menu still works.
  }
}

const itemClass =
  "flex min-h-9 w-full items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-sidebar-muted transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground focus-visible:ring-2 focus-visible:ring-sidebar-foreground/40 focus-visible:outline-none";

function LeafLink({ leaf, active, nested, onNavigate }: { leaf: NavLeaf; active: boolean; nested?: boolean; onNavigate: () => void }) {
  const Icon = leaf.icon;
  return (
    <Link
      href={leaf.href}
      aria-current={active ? "page" : undefined}
      onClick={onNavigate}
      className={cn(itemClass, nested && "min-h-8 py-1.5 pl-9 font-normal", active && "bg-sidebar-accent text-sidebar-foreground")}
    >
      {!nested && <Icon className="size-4 shrink-0" aria-hidden />}
      <span className="truncate">{leaf.label}</span>
      {leaf.soon && (
        <span className="ml-auto shrink-0 rounded border border-white/15 px-1.5 text-[10px] leading-4 font-medium tracking-wide uppercase">
          Soon<span className="sr-only"> (not available yet)</span>
        </span>
      )}
    </Link>
  );
}

function Group({
  entry,
  open,
  containsActive,
  current,
  onToggle,
  onNavigate,
  className,
}: {
  className?: string;
  entry: Extract<NavEntry, { kind: "group" }>;
  open: boolean;
  containsActive: boolean;
  current: string | null;
  onToggle: () => void;
  onNavigate: () => void;
}) {
  const panelId = useId();
  const Icon = entry.icon;
  return (
    <li className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={onToggle}
        className={cn(itemClass, containsActive && "text-sidebar-foreground")}
      >
        <Icon className="size-4 shrink-0" aria-hidden />
        <span className="truncate">{entry.label}</span>
        <ChevronRight className={cn("ml-auto size-4 shrink-0 motion-safe:transition-transform motion-safe:duration-150", open && "rotate-90")} aria-hidden />
      </button>
      <ul id={panelId} hidden={!open} className="mt-0.5 grid gap-0.5">
        {entry.children.map((c) => (
          <li key={c.href}>
            <LeafLink leaf={c} active={current === c.href} nested onNavigate={onNavigate} />
          </li>
        ))}
      </ul>
    </li>
  );
}

export function Sidebar({ permissions, organisationName, logoUrl }: { permissions: Permission[]; organisationName: string; logoUrl: string | null }) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const entries = useMemo(() => visibleNav(permissions), [permissions]);
  const current = activeHref(entries, pathname);
  const currentGroup = activeGroupId(entries, pathname);

  // Groups the person opened or closed; the group holding the current page is
  // always open, so a refresh or a direct link shows where you are.
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>({});
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- restore the saved menu state after hydration
    setOpenGroups(readOpen());
  }, []);
  const isOpen = (id: string) => id === currentGroup || Boolean(openGroups[id]);
  const toggle = (id: string) =>
    setOpenGroups((prev) => {
      const next = { ...prev, [id]: !isOpen(id) };
      writeOpen(next);
      return next;
    });

  // Mobile drawer: close on Escape and return focus to the menu button.
  const menuButton = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!drawerOpen) return;
    closeButton.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [drawerOpen]);
  const closeDrawer = () => {
    setDrawerOpen(false);
    menuButton.current?.focus();
  };

  const nav = (
    <nav aria-label="Main" className="min-h-0 flex-1 overflow-y-auto p-3">
      <ul className="grid gap-0.5">
        {entries.map((e, i) => {
          const divider = i > 0 && (e.kind === "group" || entries[i - 1].kind === "group");
          return e.kind === "link" ? (
            <li key={e.href} className={cn(divider && "mt-1 border-t border-white/10 pt-1")}>
              <LeafLink leaf={e} active={current === e.href} onNavigate={() => setDrawerOpen(false)} />
            </li>
          ) : (
            <Group
                key={e.id}
                className={cn(divider && "mt-1 border-t border-white/10 pt-1")}
                entry={e}
                open={isOpen(e.id)}
                containsActive={currentGroup === e.id}
                current={current}
                onToggle={() => toggle(e.id)}
                onNavigate={() => setDrawerOpen(false)}
              />
          );
        })}
      </ul>
    </nav>
  );

  const brand = (
    <div className="flex h-14 shrink-0 items-center gap-2 border-b border-white/10 px-5 font-semibold">
      <CalendarHeart className="size-5" aria-hidden />
      <span>CareRoster</span>
    </div>
  );

  return (
    <>
      <aside className="hidden w-60 shrink-0 flex-col bg-sidebar text-sidebar-foreground md:flex">
        {brand}
        {nav}
        <div className="flex shrink-0 items-center gap-3 border-t border-white/10 px-5 py-4 text-xs text-sidebar-muted">
          {logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoUrl} alt="" className="size-8 shrink-0 rounded bg-white object-contain p-0.5" />
          )}
          <span className="truncate">{organisationName}</span>
          <span className="ml-auto shrink-0 tabular-nums" title="CareRoster version">
            v{process.env.NEXT_PUBLIC_APP_VERSION}
          </span>
        </div>
      </aside>

      {/* Mobile */}
      <button
        ref={menuButton}
        type="button"
        onClick={() => setDrawerOpen(true)}
        className="fixed top-3 left-3 z-40 rounded-md p-2 text-foreground md:hidden"
        aria-label="Open navigation"
        aria-expanded={drawerOpen}
      >
        <Menu className="size-5" />
      </button>
      {drawerOpen && (
        <div className="fixed inset-0 z-50 md:hidden" role="dialog" aria-modal="true" aria-label="Navigation">
          <div className="absolute inset-0 bg-black/40" onClick={closeDrawer} aria-hidden />
          <aside className="relative flex h-full w-72 max-w-[85vw] flex-col bg-sidebar text-sidebar-foreground shadow-xl">
            <button ref={closeButton} type="button" onClick={closeDrawer} className="absolute top-3 right-3 rounded-md p-1.5" aria-label="Close navigation">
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
