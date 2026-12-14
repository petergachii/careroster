"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth/session";
import { dbErrorMessage, fieldErrors, type ActionResult } from "@/lib/actions";
import { siteUrl } from "@/lib/site-url";
import { organisationSchema, type OrganisationInput } from "@/lib/validation/organisation";

// ---------------------------------------------------------------- organisation

export async function updateOrganisation(input: OrganisationInput): Promise<ActionResult> {
  const session = await requirePermission("organisation.update");
  const parsed = organisationSchema.safeParse(input);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase
    .from("organisations")
    .update({ ...parsed.data, trading_name: parsed.data.trading_name || null, address_line2: parsed.data.address_line2 || null })
    .eq("id", session.active.organisationId);
  if (error) {
    if (error.code === "23505") return { fieldErrors: { abn: ["Another organisation is registered with this ABN."] } };
    return { error: dbErrorMessage(error, "Couldn't save your changes.") };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Called after the browser has uploaded the file to Storage (storage policies restrict uploads to admins of this org). */
export async function setOrganisationLogo(path: string | null): Promise<ActionResult> {
  const session = await requirePermission("organisation.update");
  const orgId = session.active.organisationId;
  if (path !== null && !new RegExp(`^${orgId}/logo-\\d+\\.(png|jpe?g|webp)$`).test(path)) {
    return { error: "Invalid logo file." };
  }
  const supabase = await createClient();
  const previous = session.active.logoPath;
  const { error } = await supabase.from("organisations").update({ logo_path: path }).eq("id", orgId);
  if (error) return { error: dbErrorMessage(error, "Couldn't update the logo.") };
  if (previous && previous !== path) await supabase.storage.from("organisation-logos").remove([previous]);
  revalidatePath("/", "layout");
  return { ok: true };
}

// ---------------------------------------------------------------- users

const inviteSchema = z.object({
  email: z.email("Enter a valid email address").trim().toLowerCase(),
  role_id: z.uuid("Choose a role"),
  scope_all: z.enum(["true", "false"]).optional(),
  employee_id: z.uuid().optional().or(z.literal("")),
});

export async function inviteUser(_: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const session = await requirePermission("users.manage");
  const parsed = inviteSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const limited = parsed.data.scope_all === "false";
  const locations = formData.getAll("location_ids").map(String).filter((v) => z.uuid().safeParse(v).success);
  if (limited && locations.length === 0) return { fieldErrors: { location_ids: ["Choose at least one location, or All locations"] } };

  const supabase = await createClient();
  const { data: token, error } = await supabase.rpc("create_role_invitation", {
    p_org: session.active.organisationId,
    p_email: parsed.data.email,
    p_role_id: parsed.data.role_id,
    p_employee: parsed.data.employee_id || undefined,
  });
  if (error || !token) return { error: dbErrorMessage(error, "Couldn't create the invitation.") };

  // Location access chosen on the form (location-limited inviters' invitations
  // are limited to their locations by the database regardless).
  if (limited) {
    const { data: inv } = await supabase
      .from("invitations")
      .select("id")
      .eq("organisation_id", session.active.organisationId)
      .eq("email", parsed.data.email)
      .is("accepted_at", null)
      .is("revoked_at", null)
      .maybeSingle();
    const { error: scopeError } = inv
      ? await supabase.rpc("set_invitation_scope", { p_invitation: inv.id, p_all: false, p_locations: locations })
      : { error: { message: "Invitation not found" } };
    if (scopeError) {
      if (inv) await supabase.rpc("revoke_invitation", { p_invitation: inv.id });
      return { error: dbErrorMessage(scopeError, "Couldn't limit the invitation to those locations.") };
    }
  }

  revalidatePath("/settings/users");
  if (parsed.data.employee_id) revalidatePath(`/employees/${parsed.data.employee_id}`);
  return {
    ok: true,
    message: `Invitation created for ${parsed.data.email}. Send them the link below. It works once, for that email address, for 7 days.`,
    data: { link: `${await siteUrl()}/invite/${token}` },
  };
}

export async function revokeInvitation(id: string): Promise<ActionResult> {
  await requirePermission("users.manage");
  const supabase = await createClient();
  const { error } = await supabase.rpc("revoke_invitation", { p_invitation: id });
  if (error) return { error: dbErrorMessage(error, "Couldn't revoke the invitation.") };
  revalidatePath("/settings/users");
  return { ok: true };
}

const memberUpdateSchema = z.object({
  membershipId: z.uuid(),
  status: z.enum(["active", "suspended"]),
});

export async function updateMember(input: z.input<typeof memberUpdateSchema>): Promise<ActionResult> {
  const session = await requirePermission("users.manage");
  const parsed = memberUpdateSchema.safeParse(input);
  if (!parsed.success) return { error: "Invalid request." };
  const { membershipId, ...changes } = parsed.data;

  const supabase = await createClient();
  const { data: target } = await supabase
    .from("organisation_memberships")
    .select("user_id")
    .eq("id", membershipId)
    .eq("organisation_id", session.active.organisationId)
    .maybeSingle();
  if (!target) return { error: "Member not found." };
  if (target.user_id === session.userId) return { error: "You can't change your own role or access." };

  const { error } = await supabase.from("organisation_memberships").update(changes).eq("id", membershipId);
  if (error) return { error: dbErrorMessage(error, "Couldn't update this member.") };
  revalidatePath("/settings/users");
  return { ok: true };
}

/** Move a member to another role. The database refuses roles with more access than the caller holds. */
export async function assignMemberRole(membershipId: string, roleId: string): Promise<ActionResult> {
  await requirePermission("users.manage");
  if (!z.uuid().safeParse(membershipId).success || !z.uuid().safeParse(roleId).success) return { error: "Invalid request." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("assign_member_role", { p_membership: membershipId, p_role: roleId });
  if (error) return { error: dbErrorMessage(error, "Couldn't change the role.") };
  revalidatePath("/settings/users");
  revalidatePath("/settings/roles", "layout");
  return { ok: true };
}

/** Turn optional location evidence at clock-in/out on or off for the organisation. */
export async function setAttendanceLocation(enabled: boolean): Promise<ActionResult> {
  const session = await requirePermission("settings.manage");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_attendance_location", { p_org: session.active.organisationId, p_enabled: enabled });
  if (error) return { error: dbErrorMessage(error, "Couldn't change the setting.") };
  revalidatePath("/settings");
  return { ok: true, message: enabled ? "Workers can now choose to share their location when clocking in or out." : "Location evidence is off." };
}

export async function setClockOutNoteRequired(required: boolean): Promise<ActionResult> {
  const session = await requirePermission("settings.manage");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_clock_out_note_required", { p_org: session.active.organisationId, p_required: required });
  if (error) return { error: dbErrorMessage(error, "Couldn't change the setting.") };
  revalidatePath("/settings");
  return { ok: true, message: required ? "Workers must now submit their progress notes before clocking out." : "Progress notes are no longer required before clock-out." };
}

/** Put an existing member into Employees (links a record with the same email, or creates one). */
export async function addMemberAsEmployee(membershipId: string): Promise<ActionResult> {
  await requirePermission("employees.manage");
  if (!z.uuid().safeParse(membershipId).success) return { error: "Invalid request." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("add_member_as_employee", { p_membership: membershipId });
  if (error || !data) return { error: dbErrorMessage(error, "Couldn't add this person to Employees.") };
  revalidatePath("/settings/users");
  revalidatePath("/employees");
  return { ok: true, data: { id: data as string } };
}

/** Limit a member to particular locations, or give them all locations. */
export async function setMemberScope(membershipId: string, all: boolean, locationIds: string[]): Promise<ActionResult> {
  await requirePermission("users.manage");
  const ids = z.array(z.uuid()).max(500).safeParse(locationIds);
  if (!z.uuid().safeParse(membershipId).success || !ids.success) return { error: "Invalid request." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_member_scope", { p_membership: membershipId, p_all: all, p_locations: ids.data });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the location access.") };
  revalidatePath("/settings/users");
  return { ok: true };
}
