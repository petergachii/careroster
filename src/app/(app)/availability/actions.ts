"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireOrgSession, requirePermission } from "@/lib/auth/session";
import { dbErrorMessage, fieldErrors, type ActionResult } from "@/lib/actions";
import { fromLocal } from "@/lib/tz";

const uuid = z.uuid();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$|^24:00$/, "Enter a time");

const windowSchema = z
  .object({ day_of_week: z.coerce.number().int().min(0).max(6), start_time: time, end_time: time })
  .refine((w) => w.end_time === "24:00" || w.end_time > w.start_time, { message: "Finish must be after start", path: ["end_time"] });

const unavailabilitySchema = z
  .object({
    kind: z.enum(["unavailable", "leave"]),
    from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a start date"),
    to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose an end date"),
    reason: z.string().trim().max(500).optional().default(""),
  })
  .refine((u) => u.to >= u.from, { message: "End date must be on or after the start date", path: ["to"] });

function refresh(employeeId: string) {
  revalidatePath("/availability");
  revalidatePath(`/employees/${employeeId}`);
}

// Row Level Security decides who may change which employee's availability
// (the worker themselves, or an administrator); these actions only validate.

export async function addAvailabilityWindow(employeeId: string, _: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const session = await requireOrgSession();
  if (!uuid.safeParse(employeeId).success) return { error: "Employee not found." };
  const parsed = windowSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("employee_availability").insert({
    organisation_id: session.active.organisationId,
    employee_id: employeeId,
    day_of_week: parsed.data.day_of_week,
    start_time: parsed.data.start_time,
    end_time: parsed.data.end_time === "24:00" ? "00:00" : parsed.data.end_time,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't save availability.") };
  refresh(employeeId);
  return { ok: true };
}

export async function removeAvailabilityWindow(employeeId: string, id: string): Promise<ActionResult> {
  await requireOrgSession();
  const supabase = await createClient();
  const { error, count } = await supabase.from("employee_availability").delete({ count: "exact" }).eq("id", id).eq("employee_id", employeeId);
  if (error || !count) return { error: dbErrorMessage(error, "Couldn't remove that time.") };
  refresh(employeeId);
  return { ok: true };
}

export async function addUnavailability(employeeId: string, _: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const session = await requireOrgSession();
  if (!uuid.safeParse(employeeId).success) return { error: "Employee not found." };
  const parsed = unavailabilitySchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const tz = session.active.timezone;
  // Whole days in the organisation's time zone: from 00:00 on the first day to 00:00 after the last.
  const endExclusive = new Date(`${parsed.data.to}T00:00:00Z`);
  endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
  const supabase = await createClient();
  const { error } = await supabase.from("employee_unavailability").insert({
    organisation_id: session.active.organisationId,
    employee_id: employeeId,
    kind: parsed.data.kind,
    starts_at: fromLocal(`${parsed.data.from}T00:00:00`, tz).toISOString(),
    ends_at: fromLocal(`${endExclusive.toISOString().slice(0, 10)}T00:00:00`, tz).toISOString(),
    reason: parsed.data.reason || null,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't save that.") };
  refresh(employeeId);
  return {
    ok: true,
    message: parsed.data.kind === "leave" ? "Leave request sent for approval." : "Unavailable dates saved.",
  };
}

export async function removeUnavailability(employeeId: string, id: string): Promise<ActionResult> {
  await requireOrgSession();
  const supabase = await createClient();
  const { error, count } = await supabase.from("employee_unavailability").delete({ count: "exact" }).eq("id", id).eq("employee_id", employeeId);
  if (error) return { error: dbErrorMessage(error, "Couldn't remove that.") };
  if (!count) return { error: "Approved leave can only be removed by a coordinator or administrator." };
  refresh(employeeId);
  return { ok: true };
}

export async function reviewLeave(id: string, approve: boolean): Promise<ActionResult> {
  const session = await requirePermission("leave.approve");
  const supabase = await createClient();
  const { error } = await supabase
    .from("employee_unavailability")
    .update({ status: approve ? "approved" : "rejected" })
    .eq("id", id)
    .eq("organisation_id", session.active.organisationId)
    .eq("status", "pending");
  if (error) return { error: dbErrorMessage(error, "Couldn't update the request.") };
  revalidatePath("/availability");
  return { ok: true };
}
