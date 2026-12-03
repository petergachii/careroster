"use server";

import { revalidatePath } from "next/cache";
import { requireOrgSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, fieldErrors, type ActionResult } from "@/lib/actions";
import { myContactSchema } from "@/lib/validation/people";

export async function updateMyContactDetails(_: ActionResult | undefined, fd: FormData): Promise<ActionResult> {
  const session = await requireOrgSession();
  const parsed = myContactSchema.safeParse(Object.fromEntries(fd));
  if (!parsed.success) return { error: "Check the highlighted fields.", fieldErrors: fieldErrors(parsed.error) };
  const supabase = await createClient();
  const { error } = await supabase.rpc("update_my_contact_details", { p_org: session.active.organisationId, p: parsed.data });
  if (error) return { error: dbErrorMessage(error, "Couldn't save your details.") };
  revalidatePath("/profile");
  return { ok: true, message: "Your details are saved." };
}
