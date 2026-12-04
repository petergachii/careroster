"use client";

import { useActionState, useState } from "react";
import { Pencil, Plus } from "lucide-react";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { CERTIFICATION_KINDS, label } from "@/lib/domain";
import type { DocumentCategory } from "@/lib/documents";
import { saveDocumentCategory } from "../../documents/actions";

function Check({ id, name, label: text, hint, defaultChecked }: { id: string; name: string; label: string; hint: string; defaultChecked: boolean }) {
  return (
    <div className="flex items-start gap-2 text-sm">
      <input id={id} type="checkbox" name={name} defaultChecked={defaultChecked} aria-describedby={`${id}-hint`} className="mt-0.5 size-4 accent-primary" />
      <div>
        <label htmlFor={id} className="font-medium">
          {text}
        </label>
        <p id={`${id}-hint`} className="text-muted-foreground">
          {hint}
        </p>
      </div>
    </div>
  );
}

export function CategoryForm({ category }: { category?: DocumentCategory }) {
  const [open, setOpen] = useState(false);
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof saveDocumentCategory>> | undefined, fd: FormData) => {
    const r = await saveDocumentCategory(prev, fd);
    if (r.ok) setOpen(false);
    return r;
  }, undefined);
  const key = category?.id ?? "new";

  if (!open)
    return category ? (
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        <Pencil /> Edit<span className="sr-only"> {category.name}</span>
      </Button>
    ) : (
      <Button onClick={() => setOpen(true)}>
        <Plus /> Add category
      </Button>
    );

  return (
    <form action={action} className="grid gap-4 rounded-lg border bg-muted/30 p-4 text-left" noValidate>
      <FormFeedback state={state} />
      {category && <input type="hidden" name="id" value={category.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField id={`cat-name-${key}`} label="Name" required error={fieldError(state, "name")}>
          <Input name="name" defaultValue={category?.name} maxLength={80} />
        </FormField>
        <FormField id={`cat-expiry-${key}`} label="Expiry date" error={fieldError(state, "expiry_rule")}>
          <NativeSelect name="expiry_rule" defaultValue={category?.expiry_rule ?? "optional"}>
            <option value="required">Required</option>
            <option value="optional">Optional</option>
            <option value="none">Doesn&apos;t expire</option>
          </NativeSelect>
        </FormField>
        <FormField id={`cat-desc-${key}`} label="Description" hint="Shown to people uploading." className="sm:col-span-2" error={fieldError(state, "description")}>
          <Textarea name="description" defaultValue={category?.description ?? ""} maxLength={500} rows={2} />
        </FormField>
        <FormField id={`cat-days-${key}`} label="Expiring soon from" hint="Days before the expiry date." error={fieldError(state, "reminder_days")}>
          <Input name="reminder_days" type="number" min={0} max={365} defaultValue={category?.reminder_days ?? 30} />
        </FormField>
        <FormField id={`cat-kind-${key}`} label="Counts as credential" hint="Optional. Lets rostering checks use it later.">
          <NativeSelect name="certification_kind" defaultValue={category?.certification_kind ?? ""}>
            <option value="">None</option>
            {CERTIFICATION_KINDS.map((k) => (
              <option key={k} value={k}>
                {label(k)}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Check id={`cat-required-${key}`} name="required" label="Every employee needs one" hint="Shown as missing until uploaded." defaultChecked={category?.required ?? false} />
        <Check id={`cat-requires_review-${key}`} name="requires_review" label="Needs review" hint="A reviewer approves each upload." defaultChecked={category?.requires_review ?? true} />
        <Check id={`cat-employee_can_view-${key}`} name="employee_can_view" label="Employees can see theirs" hint="Off for internal records." defaultChecked={category?.employee_can_view ?? true} />
        <Check id={`cat-employee_can_upload-${key}`} name="employee_can_upload" label="Employees can upload" hint="Needs “can see theirs”." defaultChecked={category?.employee_can_upload ?? true} />
        <Check id={`cat-restricted-${key}`} name="restricted" label="Restricted" hint="Managers also need the restricted-documents permission." defaultChecked={category?.restricted ?? false} />
        <Check id={`cat-blocks_rostering-${key}`} name="blocks_rostering" label="Needed to be rostered" hint="Without a valid approved one, rostering shows a conflict (overridable with permission)." defaultChecked={category?.blocks_rostering ?? false} />
        {category && <Check id={`cat-active-${key}`} name="active" label="In use" hint="Turn off to stop new uploads. Existing documents are kept." defaultChecked={category.active} />}
      </div>
      <div className="flex gap-2">
        <SubmitButton pending={pending}>Save</SubmitButton>
        <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
