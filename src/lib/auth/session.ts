import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { assuranceRedirect } from "@/lib/auth/security";
import {
  can,
  canAny,
  isRole,
  toPermissions,
  type Permission,
  type Role,
} from "@/lib/auth/permissions";

export type Membership = {
  organisationId: string;
  organisationName: string;
  timezone: string;
  logoPath: string | null;
  /** Which experience they get: manager workspace or worker app. */
  role: Role;
  roleId: string;
  roleName: string;
  /** What their role grants in this organisation (enforced again by the database). */
  permissions: Permission[];
  /** Holds the built-in Administrator role (can grant any role). */
  isAdministrator: boolean;
  /** Locations this person is limited to; null = all locations. */
  locationIds: string[] | null;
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
  // Passkey / second-factor check first: after a deadline the database refuses
  // the reads below until the session is verified.
  const gate = await assuranceRedirect(supabase);
  if (gate) redirect(gate);

  const [{ data: profile }, { data: rows }, { data: access }] =
    await Promise.all([
      supabase
        .from("user_profiles")
        .select("full_name, last_active_organisation_id")
        .eq("id", auth.user.id)
        .maybeSingle(),
      supabase
        .from("organisation_memberships")
        .select(
          "organisation_id, organisations(legal_name, trading_name, timezone, logo_path)",
        )
        .eq("user_id", auth.user.id)
        .eq("status", "active"),
      supabase.rpc("my_access"),
    ]);
  const accessByOrg = new Map(
    (
      (access ?? []) as {
        organisation_id: string;
        role_id: string;
        role_name: string;
        base_role: string;
        system_key: string | null;
        location_ids: string[] | null;
        permissions: string[];
      }[]
    ).map((a) => [a.organisation_id, a]),
  );

  const memberships: Membership[] = (rows ?? []).flatMap((r) => {
    const org = Array.isArray(r.organisations)
      ? r.organisations[0]
      : r.organisations;
    const a = accessByOrg.get(r.organisation_id as string);
    if (!org || !a || !isRole(a.base_role)) return [];
    return [
      {
        organisationId: r.organisation_id as string,
        organisationName: (org.trading_name || org.legal_name) as string,
        timezone: org.timezone as string,
        logoPath: (org.logo_path as string | null) ?? null,
        role: a.base_role,
        roleId: a.role_id,
        roleName: a.role_name,
        permissions: toPermissions(a.permissions),
        isAdministrator: a.system_key === "administrator",
        locationIds: a.location_ids ?? null,
      },
    ];
  });

  const active =
    memberships.find(
      (m) => m.organisationId === profile?.last_active_organisation_id,
    ) ??
    memberships[0] ??
    null;

  return {
    userId: auth.user.id,
    email: auth.user.email ?? "",
    fullName: profile?.full_name || auth.user.email || "",
    memberships,
    active,
  };
});

/** Requires sign-in only (no organisation needed). */
export async function requireSession() {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

/**
 * For pages inside the app: requires sign-in and an organisation. Someone
 * without one goes to /onboarding, which first checks for invitations, so
 * invited staff are never asked to create their own organisation.
 */
export async function requireOrgSession() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!session.active) {
    // Members of an organisation the platform has suspended see a notice,
    // not the "create your organisation" flow.
    const supabase = await createClient();
    const { data: suspended } = await supabase.rpc("my_suspended_organisations");
    if (Array.isArray(suspended) && suspended.length > 0) redirect("/suspended");
    redirect("/onboarding");
  }
  return session as AppSession & { active: Membership };
}

/** Server-action guard: throws if the active role lacks the permission. */
export async function requirePermission(permission: Permission) {
  const session = await requireOrgSession();
  if (!can(session.active, permission)) {
    throw new Error("You do not have permission to do that.");
  }
  return session;
}

/** Server-action guard: throws unless the active role has at least one of the permissions. */
export async function requireAnyPermission(permissions: readonly Permission[]) {
  const session = await requireOrgSession();
  if (!canAny(session.active, permissions)) {
    throw new Error("You do not have permission to do that.");
  }
  return session;
}

/**
 * Signed-in user only, without the passkey routing: for the pages that let
 * someone verify or set up a passkey (they must work before that's done).
 */
export async function requireUser() {
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) redirect("/login");
  return { userId: data.user.id, email: data.user.email ?? "" };
}
