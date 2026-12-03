"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { FormFeedback, SubmitButton } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import { COMMUNICATION_METHODS, label, PARTICIPANT_STATUSES } from "@/lib/domain";
import { AU_STATES } from "@/lib/validation/organisation";
import { participantSchema, type ParticipantInput } from "@/lib/validation/people";
import { saveParticipant } from "./actions";

type Output = ReturnType<typeof participantSchema.parse>;

export function ParticipantForm({ participantId, defaultValues }: { participantId: string | null; defaultValues: ParticipantInput }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult>();
  const { register, handleSubmit, setError, formState } = useForm<ParticipantInput, unknown, Output>({
    resolver: zodResolver(participantSchema),
    defaultValues,
  });
  const e = (k: keyof ParticipantInput) => formState.errors[k]?.message;

  const onSubmit = handleSubmit((_parsed, event) => {
    // Send the raw form values; the server validates them again.
    const raw = Object.fromEntries(new FormData(event?.target as HTMLFormElement)) as unknown as ParticipantInput;
    start(async () => {
      const r = (await saveParticipant(participantId, raw)) ?? {};
      setResult(r.error ? r : undefined);
      for (const [k, m] of Object.entries(r.fieldErrors ?? {})) if (m?.[0]) setError(k as keyof ParticipantInput, { message: m[0] });
    });
  });

  return (
    <form onSubmit={onSubmit} className="grid gap-8" noValidate>
      <FormFeedback state={result} />
      <fieldset className="grid gap-5">
        <legend className="mb-1 text-sm font-semibold">Personal details</legend>
        <div className="grid gap-5 sm:grid-cols-3">
          <FormField id="first_name" label="First name" required error={e("first_name")}>
            <Input {...register("first_name")} autoComplete="off" />
          </FormField>
          <FormField id="last_name" label="Last name" required error={e("last_name")}>
            <Input {...register("last_name")} autoComplete="off" />
          </FormField>
          <FormField id="preferred_name" label="Preferred name" error={e("preferred_name")}>
            <Input {...register("preferred_name")} autoComplete="off" />
          </FormField>
        </div>
        <div className="grid gap-5 sm:grid-cols-3">
          <FormField id="date_of_birth" label="Date of birth" required error={e("date_of_birth")}>
            <Input {...register("date_of_birth")} type="date" />
          </FormField>
          <FormField id="ndis_number" label="NDIS number" hint="9 digits" error={e("ndis_number")}>
            <Input {...register("ndis_number")} inputMode="numeric" maxLength={11} />
          </FormField>
          <FormField id="status" label="Status" required error={e("status")}>
            <NativeSelect {...register("status")}>
              {PARTICIPANT_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </div>
        <FormField id="service_commencement_date" label="Service commencement date" error={e("service_commencement_date")} className="sm:max-w-xs">
          <Input {...register("service_commencement_date")} type="date" />
        </FormField>
      </fieldset>

      <fieldset className="grid gap-5">
        <legend className="mb-1 text-sm font-semibold">Contact</legend>
        <div className="grid gap-5 sm:grid-cols-3">
          <FormField id="phone" label="Phone" error={e("phone")}>
            <Input {...register("phone")} type="tel" />
          </FormField>
          <FormField id="email" label="Email" error={e("email")}>
            <Input {...register("email")} type="email" />
          </FormField>
          <FormField id="preferred_communication" label="Preferred communication" error={e("preferred_communication")}>
            <NativeSelect {...register("preferred_communication")}>
              <option value="">Not specified</option>
              {COMMUNICATION_METHODS.map((m) => (
                <option key={m} value={m}>
                  {label(m)}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </div>
        <FormField id="address_line1" label="Street address" error={e("address_line1")}>
          <Input {...register("address_line1")} />
        </FormField>
        <div className="grid gap-5 sm:grid-cols-[2fr_1fr_1fr]">
          <FormField id="suburb" label="Suburb" error={e("suburb")}>
            <Input {...register("suburb")} />
          </FormField>
          <FormField id="state" label="State" error={e("state")}>
            <NativeSelect {...register("state")}>
              <option value="">—</option>
              {AU_STATES.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField id="postcode" label="Postcode" error={e("postcode")}>
            <Input {...register("postcode")} inputMode="numeric" maxLength={4} />
          </FormField>
        </div>
        <input type="hidden" {...register("address_line2")} />
      </fieldset>

      <div className="flex gap-2">
        <SubmitButton pending={pending}>{participantId ? "Save changes" : "Create participant"}</SubmitButton>
        <Button asChild variant="ghost">
          <Link href={participantId ? `/participants/${participantId}` : "/participants"}>Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
