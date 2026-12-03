"use client";

import { useActionState, useEffect, useRef } from "react";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { label, LOCATION_KINDS } from "@/lib/domain";
import { AU_STATES } from "@/lib/validation/organisation";
import { saveLocation } from "../configuration-actions";

export type LocationValues = {
  id?: string;
  name: string;
  kind: string;
  address_line1: string | null;
  suburb: string | null;
  state: string | null;
  postcode: string | null;
  phone: string | null;
  active: boolean;
};

const EMPTY: LocationValues = { name: "", kind: "branch", address_line1: null, suburb: null, state: null, postcode: null, phone: null, active: true };

export function LocationForm({ values = EMPTY }: { values?: LocationValues }) {
  const [state, action, pending] = useActionState(saveLocation, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  const key = values.id ?? "new";
  useEffect(() => {
    if (state?.ok && !values.id) formRef.current?.reset();
  }, [state, values.id]);

  return (
    <form ref={formRef} action={action} className="grid gap-4" noValidate>
      {values.id && <input type="hidden" name="id" value={values.id} />}
      <FormFeedback state={state} />
      <div className="grid gap-4 sm:grid-cols-[2fr_1fr_1fr]">
        <FormField id={`loc-name-${key}`} label="Name" required error={fieldError(state, "name")}>
          <Input name="name" defaultValue={values.name} placeholder="e.g. Doveton SIL house" />
        </FormField>
        <FormField id={`loc-kind-${key}`} label="Type" error={fieldError(state, "kind")}>
          <NativeSelect name="kind" defaultValue={values.kind}>
            {LOCATION_KINDS.map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id={`loc-phone-${key}`} label="Phone" error={fieldError(state, "phone")}>
          <Input name="phone" type="tel" defaultValue={values.phone ?? ""} />
        </FormField>
      </div>
      <div className="grid gap-4 sm:grid-cols-[2fr_1.4fr_1fr_1fr]">
        <FormField id={`loc-addr-${key}`} label="Street address" error={fieldError(state, "address_line1")}>
          <Input name="address_line1" defaultValue={values.address_line1 ?? ""} />
        </FormField>
        <FormField id={`loc-suburb-${key}`} label="Suburb" error={fieldError(state, "suburb")}>
          <Input name="suburb" defaultValue={values.suburb ?? ""} />
        </FormField>
        <FormField id={`loc-state-${key}`} label="State" error={fieldError(state, "state")}>
          <NativeSelect name="state" defaultValue={values.state ?? ""}>
            <option value="">—</option>
            {AU_STATES.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id={`loc-postcode-${key}`} label="Postcode" error={fieldError(state, "postcode")}>
          <Input name="postcode" inputMode="numeric" maxLength={4} defaultValue={values.postcode ?? ""} />
        </FormField>
      </div>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="active" defaultChecked={values.active} className="size-4" />
        Active
      </label>
      <div>
        <SubmitButton pending={pending}>{values.id ? "Save" : "Add location"}</SubmitButton>
      </div>
    </form>
  );
}
