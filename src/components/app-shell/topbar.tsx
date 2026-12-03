"use client";

import { useTransition } from "react";
import { Bell, Building2, Check, ChevronsUpDown, LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ROLE_LABELS, type Role } from "@/lib/auth/permissions";
import { initials } from "@/lib/utils";
import { signOut } from "@/app/(auth)/actions";
import { switchOrganisation } from "@/app/(app)/actions";

type Org = { organisationId: string; organisationName: string; role: Role };

export function Topbar({
  fullName,
  email,
  active,
  memberships,
  unreadCount,
}: {
  fullName: string;
  email: string;
  active: Org;
  memberships: Org[];
  unreadCount: number;
}) {
  const [pending, start] = useTransition();

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b bg-card px-4 pl-14 md:pl-6">
      {/* Organisation switcher: supports users who belong to several providers. */}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" className="max-w-[60vw] justify-start gap-2 px-2" disabled={pending}>
            <Building2 aria-hidden />
            <span className="truncate font-semibold">{active.organisationName}</span>
            {memberships.length > 1 && <ChevronsUpDown className="text-muted-foreground" aria-hidden />}
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuLabel className="text-xs text-muted-foreground">Organisations</DropdownMenuLabel>
          {memberships.map((m) => (
            <DropdownMenuItem
              key={m.organisationId}
              onSelect={() => m.organisationId !== active.organisationId && start(() => switchOrganisation(m.organisationId))}
            >
              <span className="flex-1 truncate">{m.organisationName}</span>
              {m.organisationId === active.organisationId && <Check aria-label="Current" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>

      <div className="ml-auto flex items-center gap-1">
        <Button variant="ghost" size="icon" className="relative" aria-label={`Notifications, ${unreadCount} unread`} title="Notifications">
          <Bell />
          {unreadCount > 0 && (
            <span className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] leading-4 font-semibold text-white">
              {unreadCount > 99 ? "99+" : unreadCount}
            </span>
          )}
        </Button>

        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" className="gap-2 px-1.5" aria-label="Account menu">
              <span className="grid size-8 place-items-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">
                {initials(fullName) || "?"}
              </span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>
              <div className="truncate">{fullName}</div>
              <div className="truncate text-xs font-normal text-muted-foreground">{email}</div>
              <div className="mt-1 text-xs font-normal text-muted-foreground">{ROLE_LABELS[active.role]}</div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => start(() => signOut())}>
              <LogOut /> Sign out
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
