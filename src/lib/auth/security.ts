import "server-only";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { routeForAssurance, type SecurityStatus } from "@/lib/auth/assurance";

export type { SecurityStatus } from "@/lib/auth/assurance";

/**
 * What the signed-in person's session proves and what their organisations
 * require (`my_security_status`, one of the calls the database allows before
 * a passkey check). Cached per request. Null when signed out.
 */
export const getSecurityStatus = cache(async (): Promise<SecurityStatus | null> => {
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_security_status");
  return (data as SecurityStatus | null) ?? null;
});

/**
 * Where to send someone before the app loads anything else, or null.
 * Routing only: the database refuses the same requests on its own.
 */
export async function assuranceRedirect(supabase: SupabaseClient): Promise<string | null> {
  const [{ data: aal }, status] = await Promise.all([supabase.auth.mfa.getAuthenticatorAssuranceLevel(), getSecurityStatus()]);
  return routeForAssurance(aal, status);
}
