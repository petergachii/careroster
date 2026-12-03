"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth/session";
import { dbErrorMessage, fieldErrors, type ActionResult } from "@/lib/actions";
import { alertSchema, contactSchema, goalSchema, participantSchema, supportInfoSchema, type ParticipantInput } from "@/lib/validation/people";

const id = z.uuid();

function ndisError(error: { code?: string; message?: string } | null) {
  return error?.code === "23505" && /ndis/i.test(error.message ?? "")
    ? { fieldErrors: { ndis_number: ["Another participant already has this NDIS number."] } }
    : null;
}

export async function saveParticipant(participantId: string | null, input: ParticipantInput): Promise<ActionResult> {
  const session = await requirePermission("participants.manage");
  const parsed = participantSchema.safeParse(input);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const orgId = session.active.organisationId;

  if (participantId) {
    if (!id.safeParse(participantId).success) return { error: "Participant not found." };
    const { error } = await supabase.from("participants").update(parsed.data).eq("id", participantId).eq("organisation_id", orgId);
    if (error) return ndisError(error) ?? { error: dbErrorMessage(error, "Couldn't save the participant.") };
    revalidatePath("/participants");
    redirect(`/participants/${participantId}`);
  }

  const { data, error } = await supabase
    .from("participants")
    .insert({ ...parsed.data, organisation_id: orgId, created_by: session.userId })
    .select("id")
    .single();
  if (error || !data) return ndisError(error) ?? { error: dbErrorMessage(error, "Couldn't create the participant.") };
  revalidatePath("/participants");
  redirect(`/participants/${data.id}`);
}

/** Archive (status discharged/inactive is kept) or restore. Participants are never hard-deleted. */
export async function setParticipantArchived(participantId: string, archived: boolean): Promise<ActionResult> {
  const session = await requirePermission("participants.manage");
  if (!id.safeParse(participantId).success) return { error: "Participant not found." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("participants")
    .update({ archived_at: archived ? new Date().toISOString() : null })
    .eq("id", participantId)
    .eq("organisation_id", session.active.organisationId);
  if (error) return { error: dbErrorMessage(error, "Couldn't update the participant.") };
  revalidatePath("/participants");
  revalidatePath(`/participants/${participantId}`);
  return { ok: true };
}

export async function saveSupportInfo(participantId: string, _: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const session = await requirePermission("participants.manage");
  const parsed = supportInfoSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("participant_sensitive_info").upsert({
    participant_id: participantId,
    organisation_id: session.active.organisationId,
    ...parsed.data,
    updated_by: session.userId,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't save support information.") };
  revalidatePath(`/participants/${participantId}`);
  return { ok: true, message: "Support information saved." };
}

export async function addContact(participantId: string, _: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const session = await requirePermission("participants.manage");
  const parsed = contactSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const orgId = session.active.organisationId;
  if (parsed.data.is_primary) {
    await supabase.from("participant_contacts").update({ is_primary: false }).eq("participant_id", participantId).eq("organisation_id", orgId);
  }
  const { error } = await supabase
    .from("participant_contacts")
    .insert({ ...parsed.data, participant_id: participantId, organisation_id: orgId });
  if (error) return { error: dbErrorMessage(error, "Couldn't add the contact.") };
  revalidatePath(`/participants/${participantId}`);
  return { ok: true };
}

export async function removeContact(participantId: string, contactId: string): Promise<ActionResult> {
  const session = await requirePermission("participants.manage");
  const supabase = await createClient();
  const { error } = await supabase
    .from("participant_contacts")
    .delete()
    .eq("id", contactId)
    .eq("organisation_id", session.active.organisationId);
  if (error) return { error: dbErrorMessage(error, "Couldn't remove the contact.") };
  revalidatePath(`/participants/${participantId}`);
  return { ok: true };
}

export async function setPreferredWorker(participantId: string, employeeId: string, preferred: boolean): Promise<ActionResult> {
  const session = await requirePermission("participants.manage");
  if (!id.safeParse(employeeId).success) return { error: "Choose a worker." };
  const supabase = await createClient();
  const orgId = session.active.organisationId;
  const { error } = preferred
    ? await supabase
        .from("participant_preferred_workers")
        .upsert({ organisation_id: orgId, participant_id: participantId, employee_id: employeeId })
    : await supabase
        .from("participant_preferred_workers")
        .delete()
        .eq("participant_id", participantId)
        .eq("employee_id", employeeId)
        .eq("organisation_id", orgId);
  if (error) return { error: dbErrorMessage(error, "Couldn't update preferred workers.") };
  revalidatePath(`/participants/${participantId}`);
  return { ok: true };
}

export async function addAlert(participantId: string, _: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const session = await requirePermission("participants.manage");
  const parsed = alertSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("participant_alerts").insert({
    ...parsed.data,
    participant_id: participantId,
    organisation_id: session.active.organisationId,
    created_by: session.userId,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't add the alert.") };
  revalidatePath(`/participants/${participantId}`);
  return { ok: true };
}

export async function setAlertActive(participantId: string, alertId: string, active: boolean): Promise<ActionResult> {
  const session = await requirePermission("participants.manage");
  if (!id.safeParse(alertId).success) return { error: "Alert not found." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("participant_alerts")
    .update({ active })
    .eq("id", alertId)
    .eq("organisation_id", session.active.organisationId);
  if (error) return { error: dbErrorMessage(error, "Couldn't update the alert.") };
  revalidatePath(`/participants/${participantId}`);
  return { ok: true };
}

export async function addGoal(participantId: string, _: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const session = await requirePermission("participants.manage");
  const parsed = goalSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.from("participant_goals").insert({
    ...parsed.data,
    participant_id: participantId,
    organisation_id: session.active.organisationId,
    created_by: session.userId,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't add the goal.") };
  revalidatePath(`/participants/${participantId}`);
  return { ok: true };
}

export async function setGoalStatus(participantId: string, goalId: string, status: "active" | "achieved" | "discontinued"): Promise<ActionResult> {
  const session = await requirePermission("participants.manage");
  if (!id.safeParse(goalId).success || !["active", "achieved", "discontinued"].includes(status)) return { error: "Goal not found." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("participant_goals")
    .update({ status })
    .eq("id", goalId)
    .eq("organisation_id", session.active.organisationId);
  if (error) return { error: dbErrorMessage(error, "Couldn't update the goal.") };
  revalidatePath(`/participants/${participantId}`);
  return { ok: true };
}
