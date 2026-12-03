"use client";

import { useActionState, useEffect, useRef, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CERTIFICATION_KINDS, label } from "@/lib/domain";
import { addChecklistItem, removeChecklistItem, saveChecklistTemplate } from "./actions";

type Option = { id: string; name: string };
export type TemplateValues = { id?: string; name: string; description: string | null; support_type_id: string | null; participant_id: string | null; active: boolean };

export function TemplateForm({ values, supportTypes, participants }: { values?: TemplateValues; supportTypes: Option[]; participants: Option[] }) {
  const [state, action, pending] = useActionState(saveChecklistTemplate, undefined);
  const ref = useRef<HTMLFormElement>(null);
  const key = values?.id ?? "new";
  useEffect(() => {
    if (state?.ok && !values?.id) ref.current?.reset();
  }, [state, values?.id]);
  return (
    <form ref={ref} action={action} className="grid gap-4" noValidate>
      {values?.id && <input type="hidden" name="id" value={values.id} />}
      <FormFeedback state={state} />
      <FormField id={`tpl-name-${key}`} label="Checklist name" required error={fieldError(state, "name")}>
        <Input name="name" defaultValue={values?.name} placeholder="e.g. Morning personal care" />
      </FormField>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id={`tpl-st-${key}`} label="For support type" error={fieldError(state, "support_type_id")} hint="Applies to every shift of this type.">
          <NativeSelect name="support_type_id" defaultValue={values?.support_type_id ?? ""}>
            <option value="">Any</option>
            {supportTypes.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id={`tpl-p-${key}`} label="For participant" error={fieldError(state, "participant_id")} hint="Only this person's shifts. Choose both to narrow further.">
          <NativeSelect name="participant_id" defaultValue={values?.participant_id ?? ""}>
            <option value="">Any</option>
            {participants.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      </div>
      <FormField id={`tpl-desc-${key}`} label="Description" error={fieldError(state, "description")}>
        <Textarea name="description" rows={2} defaultValue={values?.description ?? ""} />
      </FormField>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="active" defaultChecked={values?.active ?? true} className="size-4" /> Active (used for new shifts)
      </label>
      <div>
        <SubmitButton pending={pending}>{values?.id ? "Save" : "Create checklist"}</SubmitButton>
      </div>
    </form>
  );
}

export function AddItemForm({ templateId }: { templateId: string }) {
  const [state, action, pending] = useActionState(addChecklistItem.bind(null, templateId), undefined);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state?.ok) ref.current?.reset();
  }, [state]);
  return (
    <form ref={ref} action={action} className="grid gap-3 rounded-lg border border-dashed p-3" noValidate>
      <FormFeedback state={state?.error ? state : undefined} />
      <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
        <FormField id={`item-label-${templateId}`} label="Task" required error={fieldError(state, "label")}>
          <Input name="label" placeholder="e.g. Assist with shower" />
        </FormField>
        <FormField id={`item-cred-${templateId}`} label="Only workers holding" hint="Others must choose 'Unable to complete'.">
          <NativeSelect name="required_credential" defaultValue="">
            <option value="">No credential needed</option>
            {CERTIFICATION_KINDS.map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      </div>
      <FormField id={`item-guidance-${templateId}`} label="Guidance for the worker">
        <Textarea name="guidance" rows={2} />
      </FormField>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" name="requires_explanation" defaultChecked className="size-4" /> Require an explanation if not completed
      </label>
      <div>
        <SubmitButton pending={pending} size="sm" variant="outline">
          Add task
        </SubmitButton>
      </div>
    </form>
  );
}

export function RemoveItemButton({ itemId, labelText }: { itemId: string; labelText: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={`Remove ${labelText}`}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await removeChecklistItem(itemId);
          if (r.error) toast.error(r.error);
        })
      }
    >
      <Trash2 />
    </Button>
  );
}
