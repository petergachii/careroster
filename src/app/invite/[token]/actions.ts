"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { dbErrorMessage, type ActionResult } from "@/lib/actions";

export async function acceptInvitation(_: ActionResult | undefined, formData: FormData): Promise<ActionResult> {
  const token = String(formData.get("token") ?? "");
  if (!/^[0-9a-f]{64}$/.test(token)) return { error: "This invitation link isn't valid." };
  const supabase = await createClient();
  const { error } = await supabase.rpc("accept_invitation", { p_token: token });
  if (error) return { error: dbErrorMessage(error, "We couldn't accept this invitation. Please try again.") };
  redirect("/dashboard");
}
