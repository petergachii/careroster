"use server";

import { revalidatePath } from "next/cache";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, fieldErrors, type ActionResult } from "@/lib/actions";
import { formObject, locationSchema, supportTypeSchema } from "@/lib/validation/configuration";

const isId = (v: FormDataEntryValue | null): v is string => typeof v === "string" && /^[0-9a-f-]{36}$/.test(v);

export async function saveSupportType(_: ActionResult | undefined, fd: FormData): Promise<ActionResult> {
  const session = await requirePermission("organisation.update");
  const parsed = supportTypeSchema.safeParse(formObject(fd, ["requirements"]));
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const { requirements, ...values } = parsed.data;
  const org = session.active.organisationId;
  const id = fd.get("id");
  const supabase = await createClient();

  let typeId: string;
  if (isId(id)) {
    const { error } = await supabase.from("support_types").update(values).eq("id", id).eq("organisation_id", org);
    if (error) return { error: dbErrorMessage(error, "Couldn't save the support type.") };
    typeId = id;
  } else {
    const { data, error } = await supabase
      .from("support_types")
      .insert({ ...values, organisation_id: org, created_by: session.userId, sort_order: 100 })
      .select("id")
      .single();
    if (error || !data) return { error: error?.code === "23505" ? "A support type with this name already exists." : dbErrorMessage(error, "Couldn't create the support type.") };
    typeId = data.id;
  }

  // Replace the credential requirements with the ticked set.
  const del = supabase.from("support_type_requirements").delete().eq("support_type_id", typeId);
  const { error: delError } = requirements.length ? await del.not("kind", "in", `(${requirements.join(",")})`) : await del;
  if (delError) return { error: dbErrorMessage(delError, "Saved, but the required credentials couldn't be updated.") };
  if (requirements.length) {
    const { error } = await supabase
      .from("support_type_requirements")
      .upsert(requirements.map((kind) => ({ organisation_id: org, support_type_id: typeId, kind })), { onConflict: "support_type_id,kind", ignoreDuplicates: true });
    if (error) return { error: dbErrorMessage(error, "Saved, but the required credentials couldn't be updated.") };
  }
  revalidatePath("/settings/support-types");
  return { ok: true, message: isId(id) ? "Support type saved." : `${values.name} added.` };
}

export async function saveLocation(_: ActionResult | undefined, fd: FormData): Promise<ActionResult> {
  const session = await requirePermission("organisation.update");
  const parsed = locationSchema.safeParse(formObject(fd));
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const org = session.active.organisationId;
  const id = fd.get("id");
  const supabase = await createClient();
  const { error } = isId(id)
    ? await supabase.from("service_locations").update(parsed.data).eq("id", id).eq("organisation_id", org)
    : await supabase.from("service_locations").insert({ ...parsed.data, organisation_id: org, created_by: session.userId });
  if (error) return { error: error.code === "23505" ? "A location with this name already exists." : dbErrorMessage(error, "Couldn't save the location.") };
  revalidatePath("/settings/locations");
  return { ok: true, message: isId(id) ? "Location saved." : `${parsed.data.name} added.` };
}
