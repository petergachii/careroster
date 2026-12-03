"use client";

import { OrganisationForm } from "@/components/organisation-form";
import { createOrganisation } from "./actions";

export function OnboardingForm({ defaultEmail }: { defaultEmail: string }) {
  return (
    <OrganisationForm
      submit={createOrganisation}
      submitLabel="Create organisation"
      defaultValues={{
        legal_name: "",
        trading_name: "",
        abn: "",
        business_email: defaultEmail,
        phone: "",
        address_line1: "",
        address_line2: "",
        suburb: "",
        state: "" as never,
        postcode: "",
        timezone: "Australia/Sydney",
      }}
    />
  );
}
