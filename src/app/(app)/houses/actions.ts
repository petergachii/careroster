"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireOrgSession } from "@/lib/auth/session";
import { dbErrorMessage, fieldErrors, optionalDate, optionalText, type ActionResult } from "@/lib/actions";
import { createClient } from "@/lib/supabase/server";

const assignmentSchema = z.object({
  id: z.uuid().optional(),
  location_id: z.uuid(),
  employee_id: z.uuid("Choose an employee").optional(),
  assignment_type: z.enum(["permanent", "regular", "relief", "temporary"], "Choose the type"),
  team_role: z.enum(["member", "team_leader", "house_manager"]),
  starts_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Enter the start date"),
  ends_on: optionalDate,
  notes: optionalText(500),
});

export async function saveHouseAssignment(_prev: ActionResult | undefined, fd: FormData): Promise<ActionResult> {
  await requireOrgSession();
  const parsed = assignmentSchema.safeParse({
    id: fd.get("id") || undefined,
    location_id: fd.get("location_id"),
    employee_id: fd.get("employee_id") || undefined,
    assignment_type: fd.get("assignment_type"),
    team_role: fd.get("team_role") || "member",
    starts_on: fd.get("starts_on"),
    ends_on: fd.get("ends_on") ?? "",
    notes: fd.get("notes") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  if (!parsed.data.id && !parsed.data.employee_id) return { fieldErrors: { employee_id: ["Choose an employee"] } };
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_house_assignment", { p: parsed.data });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the assignment.") };
  revalidatePath(`/houses/${parsed.data.location_id}`);
  return { ok: true, message: "Team updated." };
}

export async function endHouseAssignment(locationId: string, assignmentId: string, endsOn: string, reason: string): Promise<ActionResult> {
  await requireOrgSession();
  if (!z.uuid().safeParse(assignmentId).success || !/^\d{4}-\d{2}-\d{2}$/.test(endsOn)) return { error: "Enter the end date." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("end_house_assignment", {
    p_assignment: assignmentId,
    p_ends_on: endsOn,
    p_reason: reason.trim().slice(0, 500) || null,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't end the assignment.") };
  revalidatePath(`/houses/${locationId}`);
  return { ok: true };
}

const requirementSchema = z.object({
  id: z.uuid().optional(),
  location_id: z.uuid(),
  label: z.string().trim().min(1, "Enter a name").max(60),
  days: z.array(z.coerce.number().int().min(0).max(6)).min(1, "Choose at least one day"),
  start_time: z.string().regex(/^\d{2}:\d{2}$/, "Enter the start time"),
  end_time: z.string().regex(/^\d{2}:\d{2}$/, "Enter the finish time"),
  workers_required: z.coerce.number().int().min(1, "At least 1").max(50, "At most 50"),
  notes: optionalText(500),
  effective_from: optionalDate,
  effective_to: optionalDate,
});

export async function saveStaffingRequirement(_prev: ActionResult | undefined, fd: FormData): Promise<ActionResult> {
  await requireOrgSession();
  const parsed = requirementSchema.safeParse({
    id: fd.get("id") || undefined,
    location_id: fd.get("location_id"),
    label: fd.get("label"),
    days: fd.getAll("days"),
    start_time: fd.get("start_time"),
    end_time: fd.get("end_time"),
    workers_required: fd.get("workers_required"),
    notes: fd.get("notes") ?? "",
    effective_from: fd.get("effective_from") ?? "",
    effective_to: fd.get("effective_to") ?? "",
  });
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("save_staffing_requirement", { p: parsed.data });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the requirement.") };
  revalidatePath(`/houses/${parsed.data.location_id}`);
  return { ok: true, message: "Staffing requirement saved." };
}

export async function deleteStaffingRequirement(locationId: string, requirementId: string): Promise<ActionResult> {
  await requireOrgSession();
  if (!z.uuid().safeParse(requirementId).success) return { error: "Invalid request." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("delete_staffing_requirement", { p_requirement: requirementId });
  if (error) return { error: dbErrorMessage(error, "Couldn't remove the requirement.") };
  revalidatePath(`/houses/${locationId}`);
  return { ok: true };
}
