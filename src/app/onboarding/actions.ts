"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getSession } from "@/lib/auth/session";
import { organisationSchema, type OrganisationInput } from "@/lib/validation/organisation";

export type OnboardingResult = { error?: string; fieldErrors?: Record<string, string[] | undefined> };

export async function createOrganisation(input: OrganisationInput): Promise<OnboardingResult> {
  const session = await getSession();
  if (!session) redirect("/login");

  // Never trust the client: validate again on the server.
  const parsed = organisationSchema.safeParse(input);
  if (!parsed.success) {
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors as Record<string, string[] | undefined> };
  }

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_organisation", { p: parsed.data });
  if (error) {
    if (error.code === "23505") {
      return { fieldErrors: { abn: ["An organisation with this ABN is already registered on CareRoster."] } };
    }
    console.error("create_organisation failed", error.code, error.message);
    return { error: "We couldn't create your organisation. Please check the details and try again." };
  }
  redirect("/dashboard");
}
