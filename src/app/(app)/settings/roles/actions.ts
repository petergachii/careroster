"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requirePermission } from "@/lib/auth/session";
import {
  dbErrorMessage,
  fieldErrors,
  optionalText,
  type ActionResult,
} from "@/lib/actions";
import { PERMISSIONS } from "@/lib/auth/permissions";
import { templateByKey } from "@/lib/auth/role-templates";

const roleSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, "Enter a name of at least 2 characters")
    .max(60, "Keep the name under 60 characters"),
  description: optionalText(300),
});

const createSchema = roleSchema.extend({
  base_role: z.enum(
    ["coordinator", "support_worker"],
    "Choose how people with this role use CareRoster",
  ),
  copy_from: z.uuid().optional().or(z.literal("")).or(z.string().regex(/^template:[a-z_]+$/)),
});

/** Create a role (optionally copying another role's permissions) and open it. */
export async function createRole(
  _: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  const session = await requirePermission("roles.manage");
  const parsed = createSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const template = parsed.data.copy_from?.startsWith("template:") ? templateByKey(parsed.data.copy_from.slice(9)) : null;
  if (parsed.data.copy_from?.startsWith("template:") && !template) return { error: "Choose a template from the list." };
  const { data: id, error } = await supabase.rpc("create_role", {
    p_org: session.active.organisationId,
    p_name: parsed.data.name,
    p_description: parsed.data.description ?? template?.description ?? undefined,
    p_base_role: template?.base ?? parsed.data.base_role,
    p_copy_from: template ? undefined : parsed.data.copy_from || undefined,
  });
  if (error || !id)
    return { error: dbErrorMessage(error, "Couldn't create the role.") };
  if (template) {
    // Only permissions the creator holds (the database refuses the rest anyway).
    const held = new Set(session.active.permissions);
    const keys = template.permissions.filter((k) => held.has(k));
    const { error: permError } = await supabase.rpc("set_role_permissions", { p_role: id, p_keys: keys });
    if (permError) return { error: dbErrorMessage(permError, "The role was created, but its permissions couldn't be set. Set them on the role page.") };
  }
  revalidatePath("/settings/roles");
  redirect(`/settings/roles/${id}`);
}

/** Duplicate a role under a new name. */
export async function duplicateRole(
  roleId: string,
  name: string,
): Promise<ActionResult> {
  const session = await requirePermission("roles.manage");
  const parsed = roleSchema.pick({ name: true }).safeParse({ name });
  if (!parsed.success || !z.uuid().safeParse(roleId).success)
    return { error: "Enter a name of at least 2 characters." };
  const supabase = await createClient();
  const { data: source } = await supabase
    .from("roles")
    .select("base_role, description")
    .eq("id", roleId)
    .eq("organisation_id", session.active.organisationId)
    .maybeSingle();
  if (!source) return { error: "Role not found." };
  const { data: id, error } = await supabase.rpc("create_role", {
    p_org: session.active.organisationId,
    p_name: parsed.data.name,
    p_description: source.description ?? undefined,
    // A copy of the Administrator role becomes a manager-workspace role.
    p_base_role:
      source.base_role === "support_worker" ? "support_worker" : "coordinator",
    p_copy_from: roleId,
  });
  if (error || !id)
    return { error: dbErrorMessage(error, "Couldn't duplicate the role.") };
  revalidatePath("/settings/roles");
  return { ok: true, data: { id: id as string } };
}

export async function updateRole(
  roleId: string,
  _: ActionResult | undefined,
  formData: FormData,
): Promise<ActionResult> {
  await requirePermission("roles.manage");
  const parsed = roleSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_role", {
    p_role: roleId,
    p_name: parsed.data.name,
    p_description: parsed.data.description ?? undefined,
  });
  if (error) return { error: dbErrorMessage(error, "Couldn't save the role.") };
  revalidatePath("/settings/roles");
  revalidatePath(`/settings/roles/${roleId}`);
  return { ok: true, message: "Role saved." };
}

export async function setRoleActive(
  roleId: string,
  active: boolean,
): Promise<ActionResult> {
  await requirePermission("roles.manage");
  const supabase = await createClient();
  const { error } = await supabase.rpc("set_role_active", {
    p_role: roleId,
    p_active: active,
  });
  if (error)
    return { error: dbErrorMessage(error, "Couldn't change the role.") };
  revalidatePath("/settings/roles");
  revalidatePath(`/settings/roles/${roleId}`);
  return { ok: true };
}

const permissionsSchema = z.array(z.enum(PERMISSIONS)).max(PERMISSIONS.length);

export async function setRolePermissions(
  roleId: string,
  keys: string[],
): Promise<ActionResult> {
  await requirePermission("roles.manage");
  const parsed = permissionsSchema.safeParse(keys);
  if (!parsed.success || !z.uuid().safeParse(roleId).success)
    return { error: "Invalid permissions." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("set_role_permissions", {
    p_role: roleId,
    p_keys: parsed.data,
  });
  if (error)
    return { error: dbErrorMessage(error, "Couldn't save the permissions.") };
  revalidatePath("/settings/roles");
  revalidatePath(`/settings/roles/${roleId}`);
  const changed = data as { added: string[]; removed: string[] } | null;
  const n = (changed?.added.length ?? 0) + (changed?.removed.length ?? 0);
  return {
    ok: true,
    message: n
      ? "Permissions saved. They apply the next time each person loads a page."
      : "Nothing changed.",
  };
}
