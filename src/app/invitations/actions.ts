"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { requireSession } from "@/lib/auth/session";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";

/** Accept an invitation found for the signed-in user's verified email. */
export async function acceptInvitationById(_: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  await requireSession();
  const id = z.uuid().safeParse(formData.get("invitation"));
  if (!id.success) return { error: "This invitation isn't valid." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("accept_invitation_by_id", { p_invitation: id.data });
  if (error) return { error: dbErrorMessage(error, "We couldn't accept this invitation. Please try again.") };
  // accept_invitation_by_id also makes the new organisation the active one.
  redirect("/dashboard");
}
