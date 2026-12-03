"use client";

import { useActionState, useState, useTransition } from "react";
import { Plus, Trash2, UserCheck, UserX, X } from "lucide-react";
import { toast } from "sonner";
import { ExpiryBadge } from "@/components/check-badge";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import { CERTIFICATION_KINDS, label } from "@/lib/domain";
import { formatDate } from "@/lib/format";
import { addCertification, addQualification, removeEmployeeRecord, setEmployeeActive } from "../actions";

export function ActiveToggle({ employeeId, active, name }: { employeeId: string; active: boolean; name: string }) {
  const toggle = async (value: boolean) => {
    const r = await setEmployeeActive(employeeId, value);
    if (r.error) toast.error(r.error);
    else toast.success(value ? "Employee reactivated" : "Employee deactivated");
  };
  if (!active) {
    return (
      <Button variant="outline" onClick={() => toggle(true)}>
        <UserCheck /> Reactivate
      </Button>
    );
  }
  return (
    <ConfirmDialog
      trigger={
        <Button variant="outline">
          <UserX /> Deactivate
        </Button>
      }
      title={`Deactivate ${name}?`}
      description="They won't be offered or assigned new shifts, and their access to participant information ends. Their records are kept."
      confirmLabel="Deactivate"
      destructive
      onConfirm={() => toggle(false)}
    />
  );
}

function useAddForm(action: (prev: ActionResult | undefined, fd: FormData) => Promise<ActionResult>) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(async (prev: ActionResult | undefined, fd: FormData) => {
    const r = await action(prev, fd);
    if (r.ok) setOpen(false);
    return r;
  }, undefined);
  return { open, setOpen, state, formAction, pending };
}

function RemoveButton({ employeeId, table, id, what }: { employeeId: string; table: "employee_qualifications" | "employee_certifications"; id: string; what: string }) {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={`Remove ${what}`}
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await removeEmployeeRecord(employeeId, table, id);
          if (r.error) toast.error(r.error);
        })
      }
    >
      <Trash2 />
    </Button>
  );
}

type Cert = { id: string; kind: string; name: string; issuer: string | null; reference_number: string | null; issued_on: string | null; expires_on: string | null };

export function CertificationsPanel({ employeeId, records, canEdit }: { employeeId: string; records: Cert[]; canEdit: boolean }) {
  const f = useAddForm(addCertification.bind(null, employeeId));
  const missing = ["first_aid", "cpr"].filter((k) => !records.some((r) => r.kind === k));
  return (
    <div className="grid gap-4">
      {missing.length > 0 && (
        <p className="text-sm text-muted-foreground">No {missing.map((m) => label(m)).join(" or ")} certificate recorded.</p>
      )}
      <ul className="grid gap-2">
        {records.map((c) => (
          <li key={c.id} className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm">
            <div className="grid gap-0.5">
              <span className="font-medium">{c.name}</span>
              <span className="text-muted-foreground">
                {label(c.kind)}
                {c.issuer && ` · ${c.issuer}`}
                {c.issued_on && ` · Issued ${formatDate(c.issued_on)}`}
              </span>
              <ExpiryBadge expiry={c.expires_on} />
            </div>
            {canEdit && <RemoveButton employeeId={employeeId} table="employee_certifications" id={c.id} what={c.name} />}
          </li>
        ))}
      </ul>
      {canEdit &&
        (f.open ? (
          <form action={f.formAction} className="grid gap-3 rounded-lg border bg-muted/30 p-4" noValidate>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField id="cert_kind" label="Type" required error={fieldError(f.state, "kind")}>
                <NativeSelect name="kind" defaultValue="first_aid">
                  {CERTIFICATION_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {label(k)}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField id="cert_name" label="Name" required error={fieldError(f.state, "name")}>
                <Input name="name" placeholder="e.g. HLTAID011 Provide First Aid" />
              </FormField>
              <FormField id="cert_issuer" label="Issued by" error={fieldError(f.state, "issuer")}>
                <Input name="issuer" />
              </FormField>
              <FormField id="cert_ref" label="Reference number" error={fieldError(f.state, "reference_number")}>
                <Input name="reference_number" />
              </FormField>
              <FormField id="cert_issued" label="Issued" error={fieldError(f.state, "issued_on")}>
                <Input name="issued_on" type="date" />
              </FormField>
              <FormField id="cert_expires" label="Expires" error={fieldError(f.state, "expires_on")}>
                <Input name="expires_on" type="date" />
              </FormField>
            </div>
            <FormFeedback state={f.state?.error ? f.state : undefined} />
            <div className="flex gap-2">
              <SubmitButton pending={f.pending} size="sm">
                Add
              </SubmitButton>
              <Button type="button" variant="ghost" size="sm" onClick={() => f.setOpen(false)}>
                <X /> Cancel
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="outline" size="sm" className="justify-self-start" onClick={() => f.setOpen(true)}>
            <Plus /> Add certification or training
          </Button>
        ))}
    </div>
  );
}

type Qual = { id: string; name: string; institution: string | null; completed_on: string | null };

export function QualificationsPanel({ employeeId, records, canEdit }: { employeeId: string; records: Qual[]; canEdit: boolean }) {
  const f = useAddForm(addQualification.bind(null, employeeId));
  return (
    <div className="grid gap-4">
      {records.length === 0 && !f.open && <p className="text-sm text-muted-foreground">No qualifications recorded.</p>}
      <ul className="grid gap-2">
        {records.map((q) => (
          <li key={q.id} className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm">
            <div className="grid gap-0.5">
              <span className="font-medium">{q.name}</span>
              <span className="text-muted-foreground">
                {[q.institution, q.completed_on && `Completed ${formatDate(q.completed_on)}`].filter(Boolean).join(" · ") || "—"}
              </span>
            </div>
            {canEdit && <RemoveButton employeeId={employeeId} table="employee_qualifications" id={q.id} what={q.name} />}
          </li>
        ))}
      </ul>
      {canEdit &&
        (f.open ? (
          <form action={f.formAction} className="grid gap-3 rounded-lg border bg-muted/30 p-4" noValidate>
            <FormField id="q_name" label="Qualification" required error={fieldError(f.state, "name")}>
              <Input name="name" placeholder="e.g. CHC33021 Certificate III in Individual Support" />
            </FormField>
            <div className="grid gap-3 sm:grid-cols-2">
              <FormField id="q_inst" label="Institution" error={fieldError(f.state, "institution")}>
                <Input name="institution" />
              </FormField>
              <FormField id="q_done" label="Completed" error={fieldError(f.state, "completed_on")}>
                <Input name="completed_on" type="date" />
              </FormField>
            </div>
            <FormFeedback state={f.state?.error ? f.state : undefined} />
            <div className="flex gap-2">
              <SubmitButton pending={f.pending} size="sm">
                Add
              </SubmitButton>
              <Button type="button" variant="ghost" size="sm" onClick={() => f.setOpen(false)}>
                <X /> Cancel
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="outline" size="sm" className="justify-self-start" onClick={() => f.setOpen(true)}>
            <Plus /> Add qualification
          </Button>
        ))}
    </div>
  );
}
