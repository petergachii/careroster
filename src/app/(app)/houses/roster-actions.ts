"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrgSession } from "@/lib/auth/session";
import { conflictsFrom, dbErrorMessage, type Conflict } from "@/lib/actions";
import { createClient } from "@/lib/supabase/server";
import { fromLocal } from "@/lib/tz";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date");
const time = z.string().regex(/^\d{2}:\d{2}$/, "Enter a time");

const patternSchema = z.object({
  location_id: z.uuid(),
  employee_id: z.uuid().nullable(),
  title: z.string().trim().max(120),
  support_type_id: z.uuid().nullable(),
  frequency: z.enum(["daily", "weekly", "fortnightly"]),
  days: z.array(z.number().int().min(0).max(6)),
  start_time: time,
  end_time: time,
  starts_on: date,
  ends_on: date,
  required_workers: z.number().int().min(1).max(20),
  override_reason: z.string().trim().max(500).optional(),
});
export type PatternInput = z.input<typeof patternSchema>;
export type PreviewRow = { on_date: string; starts_at: string; ends_at: string; conflicts: Conflict[] };

type Result<T = undefined> = { ok?: boolean; error?: string; message?: string; data?: T; conflicts?: Conflict[] };

export async function previewPattern(input: PatternInput): Promise<Result<PreviewRow[]>> {
  await requireOrgSession();
  const parsed = patternSchema.safeParse(input);
  if (!parsed.success) return { error: z.prettifyError(parsed.error) };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("preview_house_pattern", { p: parsed.data });
  if (error) return { error: dbErrorMessage(error, "Couldn't preview the roster.") };
  return { ok: true, data: (data ?? []) as PreviewRow[] };
}

export async function publishPattern(input: PatternInput): Promise<Result<{ created: number; assigned: number; left_open: string[] }>> {
  await requireOrgSession();
  const parsed = patternSchema.safeParse(input);
  if (!parsed.success) return { error: z.prettifyError(parsed.error) };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("publish_house_pattern", {
    p: { ...parsed.data, override_reason: parsed.data.override_reason || null },
  });
  if (error) {
    if (error.message === "OVERRIDE_NOT_PERMITTED") return { error: "You don't have permission to override conflicts." };
    return { error: dbErrorMessage(error, "Couldn't publish the roster.") };
  }
  revalidatePath(`/houses/${parsed.data.location_id}`, "layout");
  const r = data as { created: number; assigned: number; left_open: string[] };
  return {
    ok: true,
    data: r,
    message: `${r.created} shifts published${r.left_open.length ? `; ${r.left_open.length} left open because of conflicts` : ""}.`,
  };
}

const changeSchema = z.object({
  location_id: z.uuid(),
  recurrence_id: z.uuid(),
  scope: z.enum(["future", "all"]),
  from: date.optional(),
  shift_id: z.uuid().optional(),
  changes: z.object({
    start_time: time.optional(),
    end_time: time.optional(),
    employee_id: z.uuid().nullable().optional(),
    title: z.string().trim().min(1).max(120).optional(),
    required_workers: z.number().int().min(1).max(20).optional(),
    override_reason: z.string().trim().max(500).optional(),
  }),
});
export type ChangeInput = z.input<typeof changeSchema>;

/** Change a pattern from a shift (or a date) onwards, or the whole pattern. */
export async function changePattern(input: ChangeInput): Promise<Result<{ changed: number; left_alone: number; left_open: string[] }>> {
  const session = await requireOrgSession();
  const parsed = changeSchema.safeParse(input);
  if (!parsed.success) return { error: z.prettifyError(parsed.error) };
  const v = parsed.data;
  const supabase = await createClient();
  // The first upcoming shift of the pattern on or after the chosen date.
  let shiftId = v.shift_id;
  if (!shiftId) {
    let q = supabase
      .from("shifts")
      .select("id, starts_at")
      .eq("recurrence_id", v.recurrence_id)
      .not("status", "in", "(cancelled,completed,in_progress)")
      .gt("starts_at", new Date().toISOString())
      .order("starts_at")
      .limit(1);
    if (v.scope === "future" && v.from) {
      q = q.gte("starts_at", fromLocal(`${v.from}T00:00:00`, session.active.timezone).toISOString());
    }
    const { data: first } = await q.maybeSingle();
    if (!first) return { error: "There are no upcoming shifts in this pattern to change." };
    shiftId = first.id;
  }
  const changes = Object.fromEntries(Object.entries(v.changes).filter(([, x]) => x !== undefined && x !== ""));
  const { data, error } = await supabase.rpc("change_house_pattern", { p_shift: shiftId, p_scope: v.scope, p: changes });
  if (error) {
    const conflicts = conflictsFrom(error);
    if (conflicts) {
      const sample = [...new Set(conflicts.map((c) => c.message))].slice(0, 3).join("; ");
      return { conflicts, error: `Workers would have conflicts at the new times (${sample}). Give an override reason, or change those shifts first.` };
    }
    if (error.message === "OVERRIDE_NOT_PERMITTED") return { error: "You don't have permission to override conflicts." };
    return { error: dbErrorMessage(error, "Couldn't change the pattern.") };
  }
  revalidatePath(`/houses/${v.location_id}`, "layout");
  const r = data as { changed: number; left_alone: number; left_open: string[] };
  return {
    ok: true,
    data: r,
    message:
      `${r.changed} upcoming shifts changed.` +
      (r.left_alone ? ` ${r.left_alone} that had started, finished or been cancelled were left as they were.` : "") +
      (r.left_open.length ? ` ${r.left_open.length} left open because of conflicts.` : ""),
  };
}

export async function extendPattern(locationId: string, recurrenceId: string, until: string, overrideReason?: string): Promise<Result> {
  await requireOrgSession();
  if (!z.uuid().safeParse(recurrenceId).success || !date.safeParse(until).success) return { error: "Choose the new last date." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("extend_house_pattern", {
    p_recurrence: recurrenceId,
    p_until: until,
    p_override_reason: overrideReason?.trim() || null,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't extend the pattern.") };
  revalidatePath(`/houses/${locationId}`, "layout");
  const r = data as { created: number; left_open: string[] };
  return { ok: true, message: `${r.created} shifts added${r.left_open.length ? `; ${r.left_open.length} left open because of conflicts` : ""}.` };
}

export async function endPattern(locationId: string, recurrenceId: string, lastDate: string, reason: string): Promise<Result> {
  await requireOrgSession();
  if (!z.uuid().safeParse(recurrenceId).success || !date.safeParse(lastDate).success) return { error: "Choose the last date." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("end_house_pattern", { p_recurrence: recurrenceId, p_last_date: lastDate, p_reason: reason });
  if (error) return { error: dbErrorMessage(error, "Couldn't end the pattern.") };
  revalidatePath(`/houses/${locationId}`, "layout");
  return { ok: true, message: `Pattern ended. ${data as number} upcoming shifts cancelled.` };
}
