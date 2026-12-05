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
  if (error?.message === "Not authorised") return "Your platform role doesn't allow this.";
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
