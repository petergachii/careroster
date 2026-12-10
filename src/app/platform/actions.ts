"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePlatform } from "@/lib/platform";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";

const reason = z.string().trim().min(10, "Give a reason (at least 10 characters).").max(500);

/** Platform errors are written for people, except MFA, which sends them to verify. */
function platformError(error: { code?: string; message?: string } | null, fallback: string) {
  if (error?.message?.includes("MFA_REQUIRED")) return "Verify with your authenticator app again, then retry.";
  if (error?.code === "PASSKEY_REQUIRED" || error?.code === "STEP_UP_REQUIRED") return "Confirm it's you with your passkey, then try again.";
  if (error?.message === "Not authorised") return "Your platform role doesn't allow this.";
  if (error?.message?.includes("SUPPORT_SESSION_INACTIVE")) return "This support session has ended or expired. Start a new one.";
  return dbErrorMessage(error, fallback);
}

export async function setOrganisationStatus(input: { organisationId: string; status: "active" | "suspended"; reason: string }): Promise<ActionResult> {
  await requirePlatform("platform_superadmin");
  const parsed = z.object({ organisationId: z.uuid(), status: z.enum(["active", "suspended"]), reason }).safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the details." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_set_organisation_status", {
    p_org: parsed.data.organisationId,
    p_status: parsed.data.status,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: platformError(error, "Couldn't change the organisation's status.") };
  revalidatePath("/platform", "layout");
  const n = (data as { memberships: number }).memberships;
  return {
    ok: true,
    message:
      parsed.data.status === "suspended"
        ? `Organisation suspended. ${n} member${n === 1 ? "" : "s"} can't sign in to it until it's reactivated. Nothing was deleted.`
        : `Organisation reactivated. ${n} member${n === 1 ? "" : "s"} have their access back.`,
  };
}

export async function grantPlatformRole(input: { email: string; role: string; reason: string }): Promise<ActionResult> {
  await requirePlatform("platform_superadmin");
  const parsed = z
    .object({
      email: z.email("Enter the person's email.").trim(),
      role: z.enum(["platform_readonly_admin", "platform_support_admin", "platform_superadmin"]),
      reason,
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the details." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_grant_role", { p_email: parsed.data.email, p_role: parsed.data.role, p_reason: parsed.data.reason });
  if (error) return { error: platformError(error, "Couldn't grant the role.") };
  revalidatePath("/platform/admins");
  return { ok: true, message: "Platform role granted. They need an authenticator app to use it." };
}

export async function revokePlatformRole(input: { userId: string; reason: string }): Promise<ActionResult> {
  await requirePlatform("platform_superadmin");
  const parsed = z.object({ userId: z.uuid(), reason }).safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the details." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_revoke_role", { p_user: parsed.data.userId, p_reason: parsed.data.reason });
  if (error) return { error: platformError(error, "Couldn't remove the role.") };
  revalidatePath("/platform/admins");
  return { ok: true, message: "Platform role removed." };
}

export async function startSupportSession(input: { organisationId: string; scope: string; reason: string; minutes: number }): Promise<ActionResult & { sessionId?: string }> {
  await requirePlatform("platform_support_admin");
  const parsed = z
    .object({
      organisationId: z.uuid(),
      scope: z.enum(["read", "write"]),
      reason: z.string().trim().min(15, "Describe why you need access (at least 15 characters).").max(500),
      minutes: z.number().int().min(15).max(240),
    })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the details." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_support_start", {
    p_org: parsed.data.organisationId,
    p_scope: parsed.data.scope,
    p_reason: parsed.data.reason,
    p_minutes: parsed.data.minutes,
  });
  if (error) return { error: platformError(error, "Couldn't start the support session.") };
  revalidatePath("/platform", "layout");
  return {
    ok: true,
    sessionId: data as string,
    message: parsed.data.scope === "read" ? "Read-only session started. The organisation's administrators have been told." : "Request sent. Another superadmin needs to approve it.",
  };
}

export async function approveSupportSession(sessionId: string): Promise<ActionResult> {
  await requirePlatform("platform_superadmin");
  if (!z.uuid().safeParse(sessionId).success) return { error: "Invalid request." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_support_approve", { p_session: sessionId });
  if (error) return { error: platformError(error, "Couldn't approve the request.") };
  revalidatePath("/platform", "layout");
  return { ok: true, message: "Approved. The organisation's administrators have been told." };
}

export async function endSupportSession(sessionId: string, reason = ""): Promise<ActionResult> {
  await requirePlatform("platform_support_admin");
  if (!z.uuid().safeParse(sessionId).success) return { error: "Invalid request." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_support_end", { p_session: sessionId, p_reason: reason.slice(0, 300) });
  if (error) return { error: platformError(error, "Couldn't end the session.") };
  revalidatePath("/platform", "layout");
  return { ok: true, message: "Session ended." };
}

export async function supportAssignRole(input: { sessionId: string; membershipId: string; roleId: string; reason: string }): Promise<ActionResult> {
  await requirePlatform("platform_support_admin");
  const parsed = z.object({ sessionId: z.uuid(), membershipId: z.uuid(), roleId: z.uuid(), reason }).safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the details." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_support_assign_role", {
    p_session: parsed.data.sessionId,
    p_membership: parsed.data.membershipId,
    p_role: parsed.data.roleId,
    p_reason: parsed.data.reason,
  });
  if (error) return { error: platformError(error, "Couldn't change the role.") };
  revalidatePath(`/platform/support/${parsed.data.sessionId}`);
  return { ok: true, message: "Role changed. The organisation's administrators have been told." };
}

export async function setPlatformPasskeyPolicy(_: ActionResult, formData: FormData): Promise<ActionResult> {
  await requirePlatform("platform_superadmin");
  const parsed = z
    .object({
      date: z.string().regex(/^(\d{4}-\d{2}-\d{2})?$/),
      minutes: z.coerce.number().int().min(5, "The confirmation window must be 5 to 60 minutes.").max(60, "The confirmation window must be 5 to 60 minutes."),
    })
    .safeParse({ date: formData.get("date") ?? "", minutes: formData.get("minutes") });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the details." };
  // Platform dates start at midnight UTC (platform staff work across time zones).
  const from = parsed.data.date ? `${parsed.data.date}T00:00:00Z` : null;
  const supabase = await createClient();
  const { error } = await supabase.rpc("platform_set_passkey_policy", { p_passkey_from: from, p_step_up_minutes: parsed.data.minutes });
  if (error) return { error: platformError(error, "Couldn't save the platform passkey settings.") };
  revalidatePath("/platform/security");
  return { ok: true, message: "Saved." };
}

export async function platformResetPasskey(input: { email: string; reason: string; includeTotp: boolean }): Promise<ActionResult> {
  await requirePlatform("platform_superadmin");
  const parsed = z.object({ email: z.email().max(254), reason, includeTotp: z.boolean() }).safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the details." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_start_passkey_recovery", {
    p_email: parsed.data.email,
    p_reason: parsed.data.reason,
    p_include_totp: parsed.data.includeTotp,
  });
  if (error) return { error: platformError(error, "Couldn't reset the passkey.") };
  const d = data as { factors_removed: number; sessions_ended: number };
  revalidatePath("/platform/security");
  return { ok: true, message: `Done: ${d.factors_removed} sign-in method${d.factors_removed === 1 ? "" : "s"} removed, ${d.sessions_ended} session${d.sessions_ended === 1 ? "" : "s"} ended.` };
}
