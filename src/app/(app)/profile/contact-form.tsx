"use client";

import { useActionState } from "react";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { AU_STATES } from "@/lib/validation/organisation";
import { updateMyContactDetails } from "./actions";

type Values = { phone: string | null; address_line1: string | null; suburb: string | null; state: string | null; postcode: string | null };

export function ContactForm({ values }: { values: Values }) {
  const [state, action, pending] = useActionState(updateMyContactDetails, undefined);
  return (
    <form action={action} className="grid gap-4" noValidate>
      <FormFeedback state={state} />
      <FormField id="me-phone" label="Mobile" error={fieldError(state, "phone")}>
        <Input name="phone" type="tel" autoComplete="tel" defaultValue={values.phone ?? ""} />
      </FormField>
      <FormField id="me-address" label="Street address" hint="Used for travel records and emergencies; only administrators and coordinators see it." error={fieldError(state, "address_line1")}>
        <Input name="address_line1" autoComplete="street-address" defaultValue={values.address_line1 ?? ""} />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]">
        <FormField id="me-suburb" label="Suburb" error={fieldError(state, "suburb")}>
          <Input name="suburb" defaultValue={values.suburb ?? ""} />
        </FormField>
        <FormField id="me-state" label="State" error={fieldError(state, "state")}>
          <NativeSelect name="state" defaultValue={values.state ?? ""}>
            <option value="">—</option>
            {AU_STATES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id="me-postcode" label="Postcode" error={fieldError(state, "postcode")}>
          <Input name="postcode" inputMode="numeric" maxLength={4} defaultValue={values.postcode ?? ""} />
        </FormField>
      </div>
      <div>
        <SubmitButton pending={pending}>Save my details</SubmitButton>
      </div>
    </form>
  );
}
