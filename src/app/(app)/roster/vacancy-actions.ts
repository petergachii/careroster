"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireAnyPermission } from "@/lib/auth/session";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";

const uuid = z.uuid();

function refresh() {
  revalidatePath("/roster", "layout");
  revalidatePath("/notifications");
  revalidatePath("/dashboard");
}

/** "I'm handling this": stops escalation for everyone. The database checks access. */
export async function acknowledgeVacancy(vacancyId: string): Promise<ActionResult> {
  await requireAnyPermission(["shifts.allocate", "shifts.view_all"]);
  if (!uuid.safeParse(vacancyId).success) return { error: "Not found." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("acknowledge_vacancy", { p_vacancy: vacancyId });
  if (error) return { error: dbErrorMessage(error, "Couldn't acknowledge. Please try again.") };
  refresh();
  return { ok: true };
}

/** Close without filling (e.g. covered outside CareRoster). A reason is recorded. */
export async function closeVacancy(vacancyId: string, reason: string): Promise<ActionResult> {
  await requireAnyPermission(["shifts.allocate"]);
  if (!uuid.safeParse(vacancyId).success) return { error: "Not found." };
  const text = reason.trim().slice(0, 500);
  if (text.length < 5) return { error: "Give a reason (at least 5 characters)." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("close_vacancy", { p_vacancy: vacancyId, p_reason: text });
  if (error) return { error: dbErrorMessage(error, "Couldn't close it. Please try again.") };
  refresh();
  return { ok: true };
}
