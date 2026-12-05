"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";

export async function endSupportSessionAsOrganisation(input: { sessionId: string; reason: string }): Promise<ActionResult> {
  await requirePermission("users.manage");
  const parsed = z.object({ sessionId: z.uuid(), reason: z.string().trim().max(300) }).safeParse(input);
  if (!parsed.success) return { error: "Invalid request." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("organisation_end_support_session", { p_session: parsed.data.sessionId, p_reason: parsed.data.reason });
  if (error) return { error: dbErrorMessage(error, "Couldn't end the session.") };
  revalidatePath("/settings/platform-access");
  return { ok: true };
}
