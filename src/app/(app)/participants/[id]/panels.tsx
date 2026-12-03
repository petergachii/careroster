"use client";

import { useActionState, useState, useTransition } from "react";
import { Archive, ArchiveRestore, Phone, Plus, Star, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { addContact, removeContact, saveSupportInfo, setParticipantArchived, setPreferredWorker } from "../actions";

export function ArchiveButton({ participantId, archived, name }: { participantId: string; archived: boolean; name: string }) {
  if (archived) {
    return (
      <Button
        variant="outline"
        onClick={async () => {
          const r = await setParticipantArchived(participantId, false);
          if (r.error) toast.error(r.error);
          else toast.success("Participant restored");
        }}
      >
        <ArchiveRestore /> Restore
      </Button>
    );
  }
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline">
          <Archive /> Archive
        </Button>
      }
      title={`Archive ${name}?`}
      description="They'll be hidden from lists and can't be added to new shifts. Their records are kept, and you can restore them at any time."
      confirmLabel="Archive"
      onConfirm={async () => {
        const r = await setParticipantArchived(participantId, true);
        if (r.error) toast.error(r.error);
        else toast.success("Participant archived");
      }}
    />
  );
}

type SupportValues = {
  important_support_info: string;
  support_requirements: string;
  risk_information: string;
  worker_instructions: string;
  communication_preferences: string;
  support_preferences: string;
};

export function SupportInfoForm({ participantId, values, canEdit }: { participantId: string; values: SupportValues; canEdit: boolean }) {
  const [state, action, pending] = useActionState(saveSupportInfo.bind(null, participantId), undefined);
  const fields: [keyof SupportValues, string, string][] = [
    ["important_support_info", "Important information", "What every worker needs to know before a shift."],
    ["support_requirements", "Support requirements", "Daily living, communication, mobility, personal care."],
    ["risk_information", "Risks and management", "Known risks and how they are managed."],
    ["worker_instructions", "Instructions for workers", "Routines and step-by-step instructions shown on each confirmed shift."],
    ["communication_preferences", "Communication preferences", "How to communicate well: language, pace, aids, what to avoid."],
    ["support_preferences", "Support preferences", "How the participant likes support delivered; choices to respect."],
  ];
  if (!canEdit) {
    return (
      <dl className="grid gap-4 text-sm">
        {fields.map(([k, l]) => (
          <div key={k}>
            <dt className="font-medium">{l}</dt>
            <dd className="mt-1 whitespace-pre-wrap text-muted-foreground">{values[k] || "—"}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return (
    <form action={action} className="grid gap-4">
      {fields.map(([k, l, hint]) => (
        <FormField key={k} id={k} label={l} hint={hint} error={fieldError(state, k)}>
          <Textarea name={k} defaultValue={values[k]} rows={3} />
        </FormField>
      ))}
      <FormFeedback state={state} />
      <SubmitButton pending={pending} variant="outline" className="justify-self-start">
        Save support information
      </SubmitButton>
    </form>
  );
}

type Contact = { id: string; full_name: string; relationship: string | null; phone: string | null; email: string | null; is_primary: boolean };

export function ContactsPanel({ participantId, contacts, canEdit }: { participantId: string; contacts: Contact[]; canEdit: boolean }) {
  const [adding, setAdding] = useState(false);
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof addContact>> | undefined, fd: FormData) => {
    const r = await addContact(participantId, prev, fd);
    if (r.ok) setAdding(false);
    return r;
  }, undefined);
  const [removing, startRemove] = useTransition();

  return (
    <div className="grid gap-4">
      {contacts.length === 0 && !adding && <p className="text-sm text-muted-foreground">No emergency contacts recorded.</p>}
      <ul className="grid gap-3">
        {contacts.map((c) => (
          <li key={c.id} className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm">
            <div className="grid gap-0.5">
              <span className="flex items-center gap-1.5 font-medium">
                {c.full_name}
                {c.is_primary && <Star className="size-3.5 fill-warning text-warning" aria-label="Primary contact" />}
              </span>
              {c.relationship && <span className="text-muted-foreground">{c.relationship}</span>}
              {c.phone && (
                <a href={`tel:${c.phone}`} className="flex items-center gap-1 text-primary hover:underline">
                  <Phone className="size-3.5" aria-hidden /> {c.phone}
                </a>
              )}
              {c.email && <span className="break-all text-muted-foreground">{c.email}</span>}
            </div>
            {canEdit && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={`Remove ${c.full_name}`}
                disabled={removing}
                onClick={() =>
                  startRemove(async () => {
                    const r = await removeContact(participantId, c.id);
                    if (r.error) toast.error(r.error);
                  })
                }
              >
                <Trash2 />
              </Button>
            )}
          </li>
        ))}
      </ul>
      {canEdit &&
        (adding ? (
          <form action={action} className="grid gap-3 rounded-lg border bg-muted/30 p-4" noValidate>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField id="c_full_name" label="Name" required error={fieldError(state, "full_name")}>
                <Input name="full_name" />
              </FormField>
              <FormField id="c_relationship" label="Relationship" error={fieldError(state, "relationship")}>
                <Input name="relationship" placeholder="e.g. Mother, guardian" />
              </FormField>
              <FormField id="c_phone" label="Phone" error={fieldError(state, "phone")}>
                <Input name="phone" type="tel" />
              </FormField>
              <FormField id="c_email" label="Email" error={fieldError(state, "email")}>
                <Input name="email" type="email" />
              </FormField>
            </div>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="is_primary" className="size-4" /> Primary contact
            </label>
            <FormFeedback state={state?.error ? state : undefined} />
            <div className="flex gap-2">
              <SubmitButton pending={pending} size="sm">
                Add contact
              </SubmitButton>
              <Button type="button" variant="ghost" size="sm" onClick={() => setAdding(false)}>
                <X /> Cancel
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setAdding(true)}>
            <Plus /> Add contact
          </Button>
        ))}
    </div>
  );
}

export function PreferredWorkersPanel({
  participantId,
  employees,
  canEdit,
}: {
  participantId: string;
  employees: { id: string; name: string; preferred: boolean }[];
  canEdit: boolean;
}) {
  const [pending, start] = useTransition();
  const preferred = employees.filter((e) => e.preferred);
  const others = employees.filter((e) => !e.preferred);
  const toggle = (employeeId: string, value: boolean) =>
    start(async () => {
      const r = await setPreferredWorker(participantId, employeeId, value);
      if (r.error) toast.error(r.error);
    });

  return (
    <div className="grid gap-4">
      {preferred.length === 0 ? (
        <p className="text-sm text-muted-foreground">No preferred workers recorded.</p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {preferred.map((e) => (
            <li key={e.id} className="flex items-center gap-1 rounded-full border bg-secondary py-1 pr-1 pl-3 text-sm">
              {e.name}
              {canEdit && (
                <button
                  type="button"
                  className="rounded-full p-1 hover:bg-background"
                  aria-label={`Remove ${e.name}`}
                  disabled={pending}
                  onClick={() => toggle(e.id, false)}
                >
                  <X className="size-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit && others.length > 0 && (
        <NativeSelect
          aria-label="Add a preferred worker"
          className="sm:max-w-xs"
          value=""
          disabled={pending}
          onChange={(e) => e.target.value && toggle(e.target.value, true)}
        >
          <option value="">Add a preferred worker…</option>
          {others.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </NativeSelect>
      )}
      {canEdit && employees.length === 0 && <p className="text-sm text-muted-foreground">Add employees first.</p>}
    </div>
  );
}
