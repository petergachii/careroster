import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { getPlatformAccess } from "@/lib/platform";
import { requireSession } from "@/lib/auth/session";
import { PLATFORM_ROLE_LABELS } from "@/lib/platform-roles";
import { PlatformNav } from "./platform-nav";

export const metadata: Metadata = { title: { template: "%s · CareRoster Platform", default: "CareRoster Platform" }, robots: { index: false } };

/**
 * Platform administration, deliberately different from an organisation's
 * workspace: a dark band labelled "Platform" on every page, so nobody confuses
 * platform actions with organisation ones. Each page checks the platform role
 * and MFA itself; the database checks again on every call.
 */
export default function PlatformLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<div className="h-14 bg-sidebar" />}>
      <PlatformShell>{children}</PlatformShell>
    </Suspense>
  );
}

async function PlatformShell({ children }: { children: React.ReactNode }) {
  await requireSession();
  const access = await getPlatformAccess();
  return (
    <div className="min-h-svh bg-background">
      <header className="sticky top-0 z-20 border-b border-sidebar-border bg-sidebar text-sidebar-foreground">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 sm:px-6">
          <Link href="/platform" className="flex items-center gap-2 font-semibold">
            <ShieldCheck className="size-5" aria-hidden />
            CareRoster Platform
          </Link>
          {access && (
            <span className="rounded-full border border-sidebar-border px-2 py-0.5 text-xs">
              {PLATFORM_ROLE_LABELS[access.role]}
              {access.mfaVerified ? " · MFA verified" : ""}
            </span>
          )}
          <Link href="/dashboard" className="ml-auto flex items-center gap-1 text-sm text-sidebar-muted hover:text-sidebar-foreground">
            <ArrowLeft className="size-4" aria-hidden /> Back to CareRoster
          </Link>
        </div>
        {access?.mfaVerified && <PlatformNav role={access.role} />}
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">{children}</main>
    </div>
  );
}
