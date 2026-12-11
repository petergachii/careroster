"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";

const BUCKET = "employee-documents";

export type RemovalPreview = {
  name: string;
  removed: boolean;
  has_account: boolean;
  is_self: boolean;
  has_history: boolean;
  future_shifts: number;
  past_shifts: number;
  attendance: number;
  notes: number;
  checklists: number;
  exceptions: number;
  documents: number;
  houses: number;
  retention_years: number;
};

export async function loadRemovalPreview(employeeId: string): Promise<{ preview?: RemovalPreview; error?: string }> {
  await requirePermission("users.manage");
  if (!z.uuid().safeParse(employeeId).success) return { error: "Employee not found." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("employee_removal_preview", { p_employee: employeeId });
  if (error || !data) return { error: dbErrorMessage(error, "Couldn't load what would be removed.") };
  return { preview: data as RemovalPreview };
}

/**
 * Deletes files queued by removals through the Storage API (the only way
 * files can be deleted), then clears the ones that are gone. Returns how many
 * are still waiting.
 */
async function clearQueuedFiles(organisationId: string, names?: string[]) {
  const supabase = await createClient();
  let files = names;
  if (!files) {
    const { data } = await supabase.rpc("pending_storage_purge", { p_org: organisationId });
    files = (data as string[] | null) ?? [];
  }
  for (let i = 0; i < files.length; i += 100) {
    await supabase.storage.from(BUCKET).remove(files.slice(i, i + 100));
  }
  await supabase.rpc("complete_storage_purge", { p_org: organisationId });
  const { data: left } = await supabase.rpc("pending_storage_purge", { p_org: organisationId });
  return ((left as string[] | null) ?? []).length;
}

const removeInput = z.object({
  employeeId: z.uuid(),
  reason: z.string().trim().min(10, "Give a reason of at least 10 characters.").max(500),
  confirmName: z.string().trim().min(1, "Type the employee's full name to confirm.").max(220),
});

export async function removeEmployee(input: z.input<typeof removeInput>): Promise<ActionResult & { mode?: "deleted" | "archived" }> {
  const session = await requirePermission("users.manage");
  const parsed = removeInput.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the details." };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("remove_employee", {
    p_employee: parsed.data.employeeId,
    p_reason: parsed.data.reason,
    p_confirm_name: parsed.data.confirmName,
  });
  if (error) {
    if (error.message?.includes("STEP_UP_REQUIRED")) return { error: "Confirm it's you with your passkey (use Confirm at the top of the page), then try again." };
    return { error: dbErrorMessage(error, "Couldn't remove the employee.") };
  }
  const r = data as { mode: "deleted" | "archived"; future_shifts_unassigned: number; files: string[] };
  const left = await clearQueuedFiles(session.active.organisationId, r.files ?? []);
  revalidatePath("/employees");
  revalidatePath("/roster");
  const parts = [
    r.mode === "deleted" ? "Employee deleted." : "Employee removed. Their work history is kept as a read-only record.",
    "Their access has been revoked.",
    r.future_shifts_unassigned > 0 ? `${r.future_shifts_unassigned} upcoming shift${r.future_shifts_unassigned === 1 ? " needs" : "s need"} cover.` : null,
    left > 0 ? `${left} file${left === 1 ? "" : "s"} couldn't be deleted yet; use "Finish deleting files" under Removed employees.` : null,
  ];
  return { ok: true, mode: r.mode, message: parts.filter(Boolean).join(" ") };
}

export async function finishDeletingFiles(): Promise<ActionResult> {
  const session = await requirePermission("users.manage");
  const left = await clearQueuedFiles(session.active.organisationId);
  revalidatePath("/employees");
  return left === 0 ? { ok: true, message: "All files deleted." } : { error: `${left} file${left === 1 ? "" : "s"} still couldn't be deleted. Try again later.` };
}
