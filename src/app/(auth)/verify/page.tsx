import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth/session";
import { getSecurityStatus } from "@/lib/auth/security";
import { createClient } from "@/lib/supabase/server";
import { getPlatformAccess } from "@/lib/platform";
import { safeNextPath } from "@/lib/validation/auth";
import { VerifyForm } from "./verify-form";

export const metadata: Metadata = { title: "Verify it's you", robots: { index: false } };

export default function VerifyPage({ searchParams }: PageProps<"/verify">) {
  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Verify it&apos;s you</h1>
        <p className="text-sm text-muted-foreground">Your password is correct. Now confirm with your passkey to finish signing in.</p>
      </div>
      <Suspense fallback={<div className="h-40" />}>
        <Verify searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Verify({ searchParams }: { searchParams: PageProps<"/verify">["searchParams"] }) {
  await requireUser();
  const sp = await searchParams;
  const next = safeNextPath(typeof sp.next === "string" ? sp.next : undefined);
  const supabase = await createClient();
  const [{ data: aal }, status] = await Promise.all([supabase.auth.mfa.getAuthenticatorAssuranceLevel(), getSecurityStatus()]);
  // Nothing to verify with yet: set up a passkey instead.
  if (aal?.nextLevel !== "aal2" && !status?.has_passkey) redirect("/account/security");
  // A passkey (not an authenticator-app code) is needed when a deadline has
  // passed, or for platform administration after the platform's date.
  const platform = next.startsWith("/platform") ? await getPlatformAccess() : null;
  const passkeyNeeded = Boolean(status?.required_now) || (platform !== null && !platform.passkeyOk);
  if (aal?.currentLevel === "aal2" && !passkeyNeeded) redirect(next);
  if (passkeyNeeded && status?.session_passkey_at) redirect(next);
  if (passkeyNeeded && !status?.has_passkey) redirect("/account/security");
  const allowTotp = Boolean(status?.has_totp) && !passkeyNeeded;
  return <VerifyForm next={next} hasPasskey={Boolean(status?.has_passkey)} allowTotp={allowTotp} />;
}
