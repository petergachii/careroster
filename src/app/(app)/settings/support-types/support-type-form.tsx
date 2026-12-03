"use client";

import { useActionState, useEffect, useRef } from "react";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CERTIFICATION_KINDS, label, SHIFT_CATEGORIES } from "@/lib/domain";
import { saveSupportType } from "../configuration-actions";

export type SupportTypeValues = {
  id?: string;
  name: string;
  category: string;
  description: string | null;
  default_required_workers: number;
  worker_instructions: string | null;
  requires_checklist: boolean;
  billable: boolean;
  travel_billable: boolean;
  active: boolean;
  requirements: string[];
};

const EMPTY: SupportTypeValues = {
  name: "", category: "other", description: null, default_required_workers: 1, worker_instructions: null,
  requires_checklist: false, billable: true, travel_billable: false, active: true, requirements: [],
};

export function SupportTypeForm({ values = EMPTY }: { values?: SupportTypeValues }) {
  const [state, action, pending] = useActionState(saveSupportType, undefined);
  const formRef = useRef<HTMLFormElement>(null);
  const key = values.id ?? "new";
  useEffect(() => {
    if (state?.ok && !values.id) formRef.current?.reset();
  }, [state, values.id]);

  return (
    <form ref={formRef} action={action} className="grid gap-4" noValidate>
      {values.id && <input type="hidden" name="id" value={values.id} />}
      <FormFeedback state={state} />
      <div className="grid gap-4 sm:grid-cols-[2fr_1.4fr_1fr]">
        <FormField id={`st-name-${key}`} label="Name" required error={fieldError(state, "name")}>
          <Input name="name" defaultValue={values.name} placeholder="e.g. Supported Independent Living" />
        </FormField>
        <FormField id={`st-category-${key}`} label="Closest category" hint="Used for reports and older exports." error={fieldError(state, "category")}>
          <NativeSelect name="category" defaultValue={values.category}>
            {SHIFT_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {label(c)}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id={`st-workers-${key}`} label="Default staffing" hint="Workers per shift" error={fieldError(state, "default_required_workers")}>
          <Input name="default_required_workers" type="number" min={1} max={20} defaultValue={values.default_required_workers} />
        </FormField>
      </div>
      <FormField id={`st-desc-${key}`} label="Description" error={fieldError(state, "description")}>
        <Textarea name="description" rows={2} defaultValue={values.description ?? ""} />
      </FormField>
      <FormField
        id={`st-instr-${key}`}
        label="Standard instructions for workers"
        hint="Shown to the allocated worker on every shift of this type. Don't put participant-specific details here."
        error={fieldError(state, "worker_instructions")}
      >
        <Textarea name="worker_instructions" rows={3} defaultValue={values.worker_instructions ?? ""} />
      </FormField>
      <fieldset className="grid gap-2">
        <legend className="text-sm font-medium">Required current credentials</legend>
        <p className="text-sm text-muted-foreground">Workers without these (or with expired ones) will be flagged when allocated.</p>
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          {CERTIFICATION_KINDS.map((k) => (
            <label key={k} className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="requirements" value={k} defaultChecked={values.requirements.includes(k)} className="size-4" />
              {label(k)}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset className="flex flex-wrap gap-x-5 gap-y-2">
        <legend className="sr-only">Options</legend>
        {(
          [
            ["requires_checklist", "Checklist required", values.requires_checklist],
            ["billable", "Billable", values.billable],
            ["travel_billable", "Travel may be billable", values.travel_billable],
            ["active", "Active (available for new shifts)", values.active],
          ] as const
        ).map(([name, text, checked]) => (
          <label key={name} className="flex items-center gap-2 text-sm">
            <input type="checkbox" name={name} defaultChecked={checked} className="size-4" />
            {text}
          </label>
        ))}
      </fieldset>
      <div>
        <SubmitButton pending={pending}>{values.id ? "Save" : "Add support type"}</SubmitButton>
      </div>
    </form>
  );
}
