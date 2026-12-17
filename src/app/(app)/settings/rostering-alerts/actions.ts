"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";

const recipients = z
  .array(z.object({ user_id: z.uuid(), tier: z.enum(["primary", "secondary", "backup", "management"]), location_id: z.uuid().nullable() }))
  .max(100);

/** Who is alerted, tier by tier. The database checks each person can allocate (management: view the roster). */
export async function saveRecipients(list: z.infer<typeof recipients>): Promise<ActionResult> {
  const session = await requirePermission("settings.manage");
  const parsed = recipients.safeParse(list);
  if (!parsed.success) return { error: "Check the recipients." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_rostering_recipients", { p_org: session.active.organisationId, p_recipients: parsed.data });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the recipients.") };
  revalidatePath("/settings/rostering-alerts");
  return { ok: true, message: "Recipients saved." };
}

const int = (min: number, max: number) => z.coerce.number().int().min(min).max(max);
const settings = z.object({
  critical_window_hours: int(1, 72),
  critical_response_minutes: int(2, 60),
  high_response_minutes: int(5, 240),
  management_repeat_minutes: int(10, 240),
  phone_threshold_hours: int(0, 24),
  rostering_phone: z
    .string()
    .trim()
    .max(20)
    .refine((v) => v === "" || /^[0-9 +()-]{6,20}$/.test(v), "Enter a phone number."),
});

export async function saveAlertSettings(_: ActionResult, formData: FormData): Promise<ActionResult> {
  const session = await requirePermission("settings.manage");
  const parsed = settings.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the values." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_rostering_alert_settings", { p_org: session.active.organisationId, p: parsed.data });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the settings.") };
  revalidatePath("/settings/rostering-alerts");
  return { ok: true, message: "Saved." };
}
