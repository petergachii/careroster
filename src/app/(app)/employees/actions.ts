"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth/session";
import { dbErrorMessage, fieldErrors, type ActionResult } from "@/lib/actions";
import { certificationSchema, employeeSchema, qualificationSchema, type EmployeeInput } from "@/lib/validation/people";

const id = z.uuid();

export async function saveEmployee(employeeId: string | null, input: EmployeeInput): Promise<ActionResult> {
  const session = await requirePermission("employees.manage");
  const parsed = employeeSchema.safeParse(input);
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const orgId = session.active.organisationId;
  const values = {
    ...parsed.data,
    deactivated_at: parsed.data.status === "inactive" ? new Date().toISOString() : null,
  };

  if (employeeId) {
    if (!id.safeParse(employeeId).success) return { error: "Employee not found." };
    const { error } = await supabase.from("employees").update(values).eq("id", employeeId).eq("organisation_id", orgId);
    if (error) return { error: dbErrorMessage(error, "Couldn't save the employee.") };
    revalidatePath("/employees");
    redirect(`/employees/${employeeId}`);
  }
  const { data, error } = await supabase
    .from("employees")
    .insert({ ...values, organisation_id: orgId, created_by: session.userId })
    .select("id")
    .single();
  if (error || !data) return { error: dbErrorMessage(error, "Couldn't create the employee.") };
  revalidatePath("/employees");
  redirect(`/employees/${data.id}`);
}

export async function setEmployeeActive(employeeId: string, active: boolean): Promise<ActionResult> {
  const session = await requirePermission("employees.manage");
  if (!id.safeParse(employeeId).success) return { error: "Employee not found." };
  const supabase = await createClient();
  const { error } = await supabase
    .from("employees")
    .update({ status: active ? "active" : "inactive", deactivated_at: active ? null : new Date().toISOString() })
    .eq("id", employeeId)
    .eq("organisation_id", session.active.organisationId);
  if (error) return { error: dbErrorMessage(error, "Couldn't update the employee.") };
  revalidatePath("/employees");
  revalidatePath(`/employees/${employeeId}`);
  return { ok: true };
}

export async function addQualification(employeeId: string, _: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const session = await requirePermission("employees.manage");
  const parsed = qualificationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase
    .from("employee_qualifications")
    .insert({ ...parsed.data, employee_id: employeeId, organisation_id: session.active.organisationId });
  if (error) return { error: dbErrorMessage(error, "Couldn't add the qualification.") };
  revalidatePath(`/employees/${employeeId}`);
  return { ok: true };
}

export async function addCertification(employeeId: string, _: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const session = await requirePermission("employees.manage");
  const parsed = certificationSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase
    .from("employee_certifications")
    .insert({ ...parsed.data, employee_id: employeeId, organisation_id: session.active.organisationId });
  if (error) return { error: dbErrorMessage(error, "Couldn't add the record.") };
  revalidatePath(`/employees/${employeeId}`);
  return { ok: true };
}

export async function removeEmployeeRecord(
  employeeId: string,
  table: "employee_qualifications" | "employee_certifications",
  recordId: string,
): Promise<ActionResult> {
  const session = await requirePermission("employees.manage");
  if (!["employee_qualifications", "employee_certifications"].includes(table)) return { error: "Invalid request." };
  const supabase = await createClient();
  const { error } = await supabase
    .from(table)
    .delete()
    .eq("id", recordId)
    .eq("employee_id", employeeId)
    .eq("organisation_id", session.active.organisationId);
  if (error) return { error: dbErrorMessage(error, "Couldn't remove the record.") };
  revalidatePath(`/employees/${employeeId}`);
  return { ok: true };
}
