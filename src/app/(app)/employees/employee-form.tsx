"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { FormFeedback, SubmitButton } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/actions";
import { CHECK_STATUSES, EMPLOYEE_STATUSES, EMPLOYMENT_TYPES, label } from "@/lib/domain";
import { AU_STATES } from "@/lib/validation/organisation";
import { employeeSchema, type EmployeeInput } from "@/lib/validation/people";
import { saveEmployee } from "./actions";

type Output = ReturnType<typeof employeeSchema.parse>;

export function EmployeeForm({ employeeId, defaultValues }: { employeeId: string | null; defaultValues: EmployeeInput }) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult>();
  const { register, handleSubmit, setError, formState } = useForm<EmployeeInput, unknown, Output>({
    resolver: zodResolver(employeeSchema),
    defaultValues,
  });
  const e = (k: keyof EmployeeInput) => formState.errors[k]?.message;

  const onSubmit = handleSubmit((_parsed, event) => {
    const raw = Object.fromEntries(new FormData(event?.target as HTMLFormElement)) as unknown as EmployeeInput;
    start(async () => {
      const r = (await saveEmployee(employeeId, raw)) ?? {};
      setResult(r.error ? r : undefined);
      for (const [k, m] of Object.entries(r.fieldErrors ?? {})) if (m?.[0]) setError(k as keyof EmployeeInput, { message: m[0] });
    });
  });

  const checkSelect = (name: "ndis_screening_status" | "wwcc_status") => (
    <NativeSelect {...register(name)}>
      {CHECK_STATUSES.map((s) => (
        <option key={s} value={s}>
          {label(s)}
        </option>
      ))}
    </NativeSelect>
  );

  return (
    <form onSubmit={onSubmit} className="grid gap-8" noValidate>
      <FormFeedback state={result} />
      <fieldset className="grid gap-5">
        <legend className="mb-1 text-sm font-semibold">Personal and contact details</legend>
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField id="first_name" label="First name" required error={e("first_name")}>
            <Input {...register("first_name")} autoComplete="off" />
          </FormField>
          <FormField id="last_name" label="Last name" required error={e("last_name")}>
            <Input {...register("last_name")} autoComplete="off" />
          </FormField>
          <FormField id="email" label="Email" hint="Used when inviting them to sign in." error={e("email")}>
            <Input {...register("email")} type="email" />
          </FormField>
          <FormField id="phone" label="Mobile" error={e("phone")}>
            <Input {...register("phone")} type="tel" />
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

      <fieldset className="grid gap-5">
        <legend className="mb-1 text-sm font-semibold">Employment</legend>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          <FormField id="position" label="Position" error={e("position")}>
            <Input {...register("position")} placeholder="e.g. Support worker" />
          </FormField>
          <FormField id="employment_type" label="Employment type" required error={e("employment_type")}>
            <NativeSelect {...register("employment_type")}>
              {EMPLOYMENT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {label(t)}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField id="commencement_date" label="Start date" error={e("commencement_date")}>
            <Input {...register("commencement_date")} type="date" />
          </FormField>
          <FormField id="status" label="Status" required error={e("status")}>
            <NativeSelect {...register("status")}>
              {EMPLOYEE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {label(s)}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </div>
      </fieldset>

      <fieldset className="grid gap-5">
        <legend className="mb-1 text-sm font-semibold">Worker checks</legend>
        <div className="grid gap-5 sm:grid-cols-3">
          <FormField id="ndis_screening_status" label="NDIS Worker Screening" required error={e("ndis_screening_status")}>
            {checkSelect("ndis_screening_status")}
          </FormField>
          <FormField id="ndis_screening_number" label="Clearance number" error={e("ndis_screening_number")}>
            <Input {...register("ndis_screening_number")} />
          </FormField>
          <FormField id="ndis_screening_expiry" label="Expiry" error={e("ndis_screening_expiry")}>
            <Input {...register("ndis_screening_expiry")} type="date" />
          </FormField>
          <FormField id="wwcc_status" label="Working with Children Check" required error={e("wwcc_status")}>
            {checkSelect("wwcc_status")}
          </FormField>
          <FormField id="wwcc_number" label="WWCC number" error={e("wwcc_number")}>
            <Input {...register("wwcc_number")} />
          </FormField>
          <FormField id="wwcc_expiry" label="Expiry" error={e("wwcc_expiry")}>
            <Input {...register("wwcc_expiry")} type="date" />
          </FormField>
        </div>
        <p className="text-sm text-muted-foreground">
          First aid, CPR and training records are added on the employee&apos;s page after saving.
        </p>
      </fieldset>

      <fieldset className="grid gap-5">
        <legend className="mb-1 text-sm font-semibold">Skills and preferences</legend>
        <FormField id="skills" label="Skills" hint="Separate with commas, e.g. Manual handling, Auslan, PEG feeding" error={e("skills")}>
          <Input {...register("skills")} />
        </FormField>
        <FormField id="experience_summary" label="Experience" error={e("experience_summary")}>
          <Textarea {...register("experience_summary")} rows={3} />
        </FormField>
        <div className="grid gap-5 sm:grid-cols-[2fr_1fr]">
          <FormField id="preferred_locations" label="Preferred working locations" hint="Suburbs or regions, separated with commas" error={e("preferred_locations")}>
            <Input {...register("preferred_locations")} />
          </FormField>
          <FormField id="preferred_weekly_hours" label="Preferred hours per week" error={e("preferred_weekly_hours")}>
            <Input {...register("preferred_weekly_hours")} type="number" min={0} max={168} step="0.5" />
          </FormField>
        </div>
      </fieldset>

      <div className="flex gap-2">
        <SubmitButton pending={pending}>{employeeId ? "Save changes" : "Create employee"}</SubmitButton>
        <Button asChild variant="ghost">
          <Link href={employeeId ? `/employees/${employeeId}` : "/employees"}>Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
