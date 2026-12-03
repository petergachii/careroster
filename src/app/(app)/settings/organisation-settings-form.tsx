"use client";

import { OrganisationForm } from "@/components/organisation-form";
import type { OrganisationInput } from "@/lib/validation/organisation";
import { updateOrganisation } from "./actions";

export function OrganisationSettingsForm({ defaultValues }: { defaultValues: OrganisationInput }) {
  return (
    <OrganisationForm
      defaultValues={defaultValues}
      submit={updateOrganisation}
      submitLabel="Save changes"
      successMessage="Organisation details saved"
    />
  );
}
