"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";
import { fromLocal } from "@/lib/tz";

const date = z
  .string()
  .trim()
  .regex(/^(\d{4}-\d{2}-\d{2})?$/, "Choose a date.")
  .transform((v) => v || null);

/** Organisation passkey dates: everyone, and (optionally earlier) privileged roles. */
export async function savePasskeyPolicy(_: ActionResult, formData: FormData): Promise<ActionResult> {
  const session = await requirePermission("users.manage");
  const parsed = z.object({ everyone: date, privileged: date }).safeParse({ everyone: formData.get("everyone") ?? "", privileged: formData.get("privileged") ?? "" });
  if (!parsed.success) return { error: "Choose valid dates." };
  const { organisationId, timezone } = session.active;
  // A date means "from the start of that day" in the organisation's time zone.
  const at = (d: string | null) => (d ? fromLocal(`${d}T00:00:00`, timezone).toISOString() : null);
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_passkey_policy", {
    p_org: organisationId,
    p_everyone_from: at(parsed.data.everyone),
    p_privileged_from: at(parsed.data.privileged),
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the passkey dates.") };
  revalidatePath("/settings/security");
  return { ok: true, message: "Saved. Everyone affected has been notified." };
}

/** Removes a member's passkeys after they lose a device, and ends their sessions. */
export async function resetMemberPasskey(input: { userId: string; reason: string; includeTotp: boolean }): Promise<ActionResult> {
  const session = await requirePermission("users.manage");
  const parsed = z
    .object({ userId: z.uuid(), reason: z.string().trim().min(10, "Give a reason of at least 10 characters.").max(300), includeTotp: z.boolean() })
    .safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid request." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("start_passkey_recovery", {
    p_org: session.active.organisationId,
    p_user: parsed.data.userId,
    p_reason: parsed.data.reason,
    p_include_totp: parsed.data.includeTotp,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't reset the passkey.") };
  revalidatePath("/settings/security");
  return { ok: true, message: "Passkey reset. They've been signed out everywhere and can add a new passkey when they next sign in." };
}
