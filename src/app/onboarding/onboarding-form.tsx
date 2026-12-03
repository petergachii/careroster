"use client";

import { useTransition, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { CircleAlert, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import {
  AU_STATES,
  AU_TIMEZONES,
  organisationSchema,
  type Organisation,
  type OrganisationInput,
} from "@/lib/validation/organisation";
import { createOrganisation } from "./actions";

const TZ_LABELS: Record<(typeof AU_TIMEZONES)[number], string> = {
  "Australia/Sydney": "Sydney, Canberra (NSW/ACT)",
  "Australia/Melbourne": "Melbourne (VIC)",
  "Australia/Brisbane": "Brisbane (QLD)",
  "Australia/Adelaide": "Adelaide (SA)",
  "Australia/Darwin": "Darwin (NT)",
  "Australia/Perth": "Perth (WA)",
  "Australia/Hobart": "Hobart (TAS)",
  "Australia/Broken_Hill": "Broken Hill (NSW)",
  "Australia/Lord_Howe": "Lord Howe Island",
  "Australia/Eucla": "Eucla (WA)",
};

const STATE_TZ: Record<(typeof AU_STATES)[number], (typeof AU_TIMEZONES)[number]> = {
  ACT: "Australia/Sydney",
  NSW: "Australia/Sydney",
  NT: "Australia/Darwin",
  QLD: "Australia/Brisbane",
  SA: "Australia/Adelaide",
  TAS: "Australia/Hobart",
  VIC: "Australia/Melbourne",
  WA: "Australia/Perth",
};

export function OnboardingForm({ defaultEmail }: { defaultEmail: string }) {
  const [pending, startTransition] = useTransition();
  const [serverError, setServerError] = useState<string>();
  const form = useForm<OrganisationInput, unknown, Organisation>({
    resolver: zodResolver(organisationSchema),
    defaultValues: {
      legal_name: "",
      trading_name: "",
      abn: "",
      business_email: defaultEmail,
      phone: "",
      address_line1: "",
      address_line2: "",
      suburb: "",
      state: undefined,
      postcode: "",
      timezone: "Australia/Sydney",
    },
  });
  const { register, handleSubmit, setError, setValue, formState } = form;
  const e = (k: keyof OrganisationInput) => formState.errors[k]?.message;

  const onSubmit = handleSubmit((values) => {
    setServerError(undefined);
    startTransition(async () => {
      const result = await createOrganisation(values);
      if (result?.error) setServerError(result.error);
      for (const [k, msgs] of Object.entries(result?.fieldErrors ?? {})) {
        if (msgs?.[0]) setError(k as keyof OrganisationInput, { message: msgs[0] });
      }
    });
  });

  return (
    <form onSubmit={onSubmit} className="grid gap-8" noValidate>
      {serverError && (
        <Alert variant="destructive">
          <CircleAlert aria-hidden />
          <AlertDescription>{serverError}</AlertDescription>
        </Alert>
      )}

      <fieldset className="grid gap-5">
        <legend className="mb-1 text-sm font-semibold">Business details</legend>
        <FormField id="legal_name" label="Registered business name" required error={e("legal_name")}>
          <Input {...register("legal_name")} autoComplete="organization" />
        </FormField>
        <FormField id="trading_name" label="Trading name" hint="If different from the registered name." error={e("trading_name")}>
          <Input {...register("trading_name")} />
        </FormField>
        <FormField id="abn" label="ABN" required error={e("abn")}>
          <Input {...register("abn")} inputMode="numeric" placeholder="11 digits" />
        </FormField>
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField id="business_email" label="Business email" required error={e("business_email")}>
            <Input {...register("business_email")} type="email" autoComplete="email" />
          </FormField>
          <FormField id="phone" label="Contact number" required error={e("phone")}>
            <Input {...register("phone")} type="tel" autoComplete="tel" />
          </FormField>
        </div>
      </fieldset>

      <fieldset className="grid gap-5">
        <legend className="mb-1 text-sm font-semibold">Business address</legend>
        <FormField id="address_line1" label="Street address" required error={e("address_line1")}>
          <Input {...register("address_line1")} autoComplete="address-line1" />
        </FormField>
        <FormField id="address_line2" label="Address line 2" error={e("address_line2")}>
          <Input {...register("address_line2")} autoComplete="address-line2" />
        </FormField>
        <div className="grid gap-5 sm:grid-cols-[2fr_1fr_1fr]">
          <FormField id="suburb" label="Suburb" required error={e("suburb")}>
            <Input {...register("suburb")} autoComplete="address-level2" />
          </FormField>
          <FormField id="state" label="State" required error={e("state")}>
            <NativeSelect
              {...register("state", {
                onChange: (ev) => {
                  const tz = STATE_TZ[ev.target.value as keyof typeof STATE_TZ];
                  if (tz) setValue("timezone", tz);
                },
              })}
              defaultValue=""
            >
              <option value="" disabled>
                Select
              </option>
              {AU_STATES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField id="postcode" label="Postcode" required error={e("postcode")}>
            <Input {...register("postcode")} inputMode="numeric" autoComplete="postal-code" maxLength={4} />
          </FormField>
        </div>
        <FormField
          id="timezone"
          label="Time zone"
          required
          hint="All rosters and shift times use this time zone."
          error={e("timezone")}
        >
          <NativeSelect {...register("timezone")}>
            {AU_TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>
                {TZ_LABELS[tz]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      </fieldset>

      <Button type="submit" size="lg" disabled={pending}>
        {pending && <Loader2 className="animate-spin" aria-hidden />}
        Create organisation
      </Button>
    </form>
  );
}
