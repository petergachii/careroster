import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { ArrowLeft, ShieldCheck } from "lucide-react";
import { requireUser } from "@/lib/auth/session";
import { getSecurityStatus } from "@/lib/auth/security";
import { createClient } from "@/lib/supabase/server";
import { SecurityPanel, type Overview } from "./security-panel";

export const metadata: Metadata = { title: "Sign-in and security", robots: { index: false } };

/**
 * Outside the app shell on purpose: it must work before a passkey is set up,
 * when everything else is closed.
 */
export default function AccountSecurityPage() {
  return (
    <div className="min-h-svh bg-background">
      <header className="border-b">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-4 py-3 sm:px-6">
          <ShieldCheck className="size-5 text-primary" aria-hidden />
          <span className="font-semibold">Sign-in and security</span>
          <Link href="/dashboard" className="ml-auto flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
            <ArrowLeft className="size-4" aria-hidden /> Back to CareRoster
          </Link>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-3xl px-4 py-6 sm:px-6">
        <Suspense fallback={<div className="h-64" aria-busy="true" />}>
          <Content />
        </Suspense>
      </main>
    </div>
  );
}

async function Content() {
  const user = await requireUser();
  const supabase = await createClient();
  const [{ data: overview }, status, { data: aal }] = await Promise.all([
    supabase.rpc("my_security_overview"),
    getSecurityStatus(),
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
  ]);
  if (!overview || !status) throw new Error("Couldn't load your security settings.");
  const recentMs = status.step_up_minutes * 60_000;
  // eslint-disable-next-line react-hooks/purity -- server render: the current time is the point
  const now = Date.now();
  const recentPasskey = Boolean(status.session_passkey_at) && now - new Date(status.session_passkey_at as string).getTime() < recentMs;
  return (
    <SecurityPanel
      email={user.email}
      overview={overview as Overview}
      status={status}
      recentPasskey={recentPasskey}
      // A person with an authenticator app who hasn't used it this session must
      // verify before Supabase lets them add another factor.
      needsVerifyFirst={aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2"}
    />
  );
}
