"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { requireOrgSession } from "@/lib/auth/session";
import { z } from "zod";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";

export async function markNotificationRead(id: string): Promise<ActionResult> {
  await requireOrgSession();
  if (!z.uuid().safeParse(id).success) return { error: "Invalid request." };
  const supabase = await createClient();
  // RLS + column grant: users can only set read_at on their own notifications.
  const { error } = await supabase.from("notifications").update({ read_at: new Date().toISOString() }).eq("id", id).is("read_at", null);
  if (error) return { error: dbErrorMessage(error, "Couldn't update the notification.") };
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function markAllNotificationsRead(): Promise<ActionResult> {
  const session = await requireOrgSession();
  const supabase = await createClient();
  const { error } = await supabase.rpc("mark_notifications_read", { p_org: session.active.organisationId });
  if (error) return { error: dbErrorMessage(error, "Couldn't update notifications.") };
  revalidatePath("/", "layout");
  return { ok: true };
}
