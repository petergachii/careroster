import { Suspense } from "react";
import { requireOrgSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { Sidebar } from "@/components/app-shell/sidebar";
import { Topbar } from "@/components/app-shell/topbar";
import { MobileTabs } from "@/components/app-shell/mobile-tabs";
import { logoUrl } from "@/lib/env";
import { getPlatformAccess } from "@/lib/platform";
import { getSecurityStatus } from "@/lib/auth/security";
import { hasPrivilegedPermission } from "@/lib/auth/permissions";
import { SecurityBanner } from "@/components/security/security-banner";
import { CoverBanner } from "@/components/app-shell/cover-banner";
import { canAny } from "@/lib/auth/permissions";
import { unacknowledgedUrgent } from "@/lib/vacancies";

/**
 * Everything in the app depends on who is signed in, so the authenticated
 * shell streams in behind a Suspense boundary (required with Cache
 * Components). Nothing user-specific is cached on the server.
 */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={<ShellSkeleton />}>
      <AuthedShell>{children}</AuthedShell>
    </Suspense>
  );
}

async function AuthedShell({ children }: { children: React.ReactNode }) {
  const session = await requireOrgSession();
  const supabase = await createClient();
  const rostering = canAny(session.active, ["shifts.allocate", "shifts.view_all"]);
  const [{ count }, platform, security, urgent] = await Promise.all([
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("organisation_id", session.active.organisationId)
      .is("read_at", null),
    getPlatformAccess(),
    getSecurityStatus(),
    rostering ? unacknowledgedUrgent(session.active.organisationId, session.userId) : Promise.resolve(0),
  ]);
  const privileged = hasPrivilegedPermission(session.active.permissions);
  // The nearest deadline that applies to this person (privileged roles may have an earlier one).
  const deadline = [security?.deadline, privileged ? security?.privileged_deadline : null].filter(Boolean).sort()[0] ?? null;

  return (
    <div className="flex h-svh overflow-hidden">
      <Sidebar permissions={session.active.permissions} organisationName={session.active.organisationName} logoUrl={logoUrl(session.active.logoPath)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar
          userId={session.userId}
          fullName={session.fullName}
          email={session.email}
          active={session.active}
          memberships={session.memberships}
          unreadCount={count ?? 0}
          platformAdmin={Boolean(platform)}
        />
        <SecurityBanner
          deadline={deadline}
          needsPasskey={Boolean(security && !security.has_passkey)}
          stepUp={Boolean(security?.step_up_required && privileged)}
        />
        <CoverBanner count={urgent} />
        <main id="main" className="flex-1 overflow-y-auto">
          <div className="mx-auto w-full max-w-6xl p-4 sm:p-6 lg:p-8">{children}</div>
        </main>
        {session.active.role === "support_worker" && <MobileTabs unread={count ?? 0} />}
      </div>
    </div>
  );
}

function ShellSkeleton() {
  return (
    <div className="flex h-svh overflow-hidden" aria-busy="true">
      <div className="hidden w-60 shrink-0 bg-sidebar md:block" />
      <div className="flex flex-1 flex-col">
        <div className="h-14 border-b bg-card" />
        <span className="sr-only">Loading…</span>
      </div>
    </div>
  );
}
