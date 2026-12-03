import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { can, isRole, type Permission, type Role } from "@/lib/auth/permissions";

export type Membership = {
  organisationId: string;
  organisationName: string;
  timezone: string;
  logoPath: string | null;
  role: Role;
};

export type AppSession = {
  userId: string;
  email: string;
  fullName: string;
  memberships: Membership[];
  active: Membership | null;
};

/**
 * The verified current user, their memberships, and the active
 * organisation. Cached per request. Returns null when signed out.
 */
export const getSession = cache(async (): Promise<AppSession | null> => {
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser(); // verified with the Auth server
  if (!auth.user) return null;

  const [{ data: profile }, { data: rows }] = await Promise.all([
    supabase.from("user_profiles").select("full_name, last_active_organisation_id").eq("id", auth.user.id).maybeSingle(),
    supabase
      .from("organisation_memberships")
      .select("organisation_id, role, organisations(legal_name, trading_name, timezone, logo_path)")
      .eq("user_id", auth.user.id)
      .eq("status", "active"),
  ]);

  const memberships: Membership[] = (rows ?? []).flatMap((r) => {
    const org = Array.isArray(r.organisations) ? r.organisations[0] : r.organisations;
    if (!org || !isRole(r.role)) return [];
    return [
      {
        organisationId: r.organisation_id as string,
        organisationName: (org.trading_name || org.legal_name) as string,
        timezone: org.timezone as string,
        logoPath: (org.logo_path as string | null) ?? null,
        role: r.role,
      },
    ];
  });

  const active =
    memberships.find((m) => m.organisationId === profile?.last_active_organisation_id) ?? memberships[0] ?? null;

  return {
    userId: auth.user.id,
    email: auth.user.email ?? "",
    fullName: profile?.full_name || auth.user.email || "",
    memberships,
    active,
  };
});

/** For pages inside the app: requires sign-in and an organisation. */
export async function requireOrgSession() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.active) redirect("/onboarding");
  return session as AppSession & { active: Membership };
}

/** Server-action guard: throws if the active role lacks the permission. */
export async function requirePermission(permission: Permission) {
  const session = await requireOrgSession();
  if (!can(session.active.role, permission)) {
    throw new Error("You do not have permission to do that.");
  }
  return session;
}
