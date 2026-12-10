import "server-only";
import { cache } from "react";
import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { PLATFORM_RANK, type PlatformRole } from "@/lib/platform-roles";

export type PlatformAccess = { role: PlatformRole; mfaVerified: boolean; passkeyOk: boolean };

/**
 * The signed-in person's platform role, if any. Platform roles are separate
 * from organisation roles and are held in a table the API can't reach; the
 * database also requires an MFA-verified session for every platform function,
 * so this is only for routing and display.
 */
export const getPlatformAccess = cache(async (): Promise<PlatformAccess | null> => {
  const supabase = await createClient();
  const { data } = await supabase.rpc("platform_whoami");
  if (!data) return null;
  const d = data as { role: PlatformRole; mfa_verified: boolean; passkey_ok?: boolean };
  return { role: d.role, mfaVerified: Boolean(d.mfa_verified), passkeyOk: d.passkey_ok !== false };
});

/**
 * Guard for /platform pages. Anyone without a platform role gets a plain 404
 * (the area isn't advertised). Platform admins without an MFA-verified session
 * are sent to verify first.
 */
export async function requirePlatform(min: PlatformRole = "platform_readonly_admin") {
  const session = await requireSession();
  const access = await getPlatformAccess();
  if (!access || PLATFORM_RANK[access.role] < PLATFORM_RANK[min]) notFound();
  if (!access.mfaVerified) redirect("/platform/mfa");
  // After the platform passkey date, an authenticator-app session isn't enough.
  if (!access.passkeyOk) redirect("/verify?next=%2Fplatform");
  return { ...access, userId: session.userId, email: session.email };
}

export function atLeast(role: PlatformRole, min: PlatformRole) {
  return PLATFORM_RANK[role] >= PLATFORM_RANK[min];
}
