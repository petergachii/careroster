"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { getSession } from "@/lib/auth/session";

/** Switch the active organisation. Only organisations the user belongs to are accepted. */
export async function switchOrganisation(organisationId: string) {
  const session = await getSession();
  if (!session || !session.memberships.some((m) => m.organisationId === organisationId)) {
    throw new Error("You are not a member of that organisation.");
  }
  const supabase = await createClient();
  const { error } = await supabase
    .from("user_profiles")
    .update({ last_active_organisation_id: organisationId })
    .eq("id", session.userId);
  if (error) throw new Error("Could not switch organisation.");
  revalidatePath("/", "layout");
}
