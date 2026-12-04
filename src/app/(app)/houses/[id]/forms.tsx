"use client";

import { useActionState, useState } from "react";
import { Pencil, Plus, Trash2, UserMinus } from "lucide-react";
import { toast } from "sonner";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import { ASSIGNMENT_TYPES, DAY_OPTIONS, TEAM_ROLES, shortTime, type HouseAssignment } from "@/lib/houses";
import { deleteStaffingRequirement, endHouseAssignment, saveHouseAssignment, saveStaffingRequirement } from "../actions";

function useClosingForm(action: (prev: ActionResult | undefined, fd: FormData) => Promise<ActionResult>) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(async (prev: ActionResult | undefined, fd: FormData) => {
    const r = await action(prev, fd);
    if (r.ok) {
      setOpen(false);
      toast.success(r.message ?? "Saved");
    }
    return r;
  }, undefined);
  return { open, setOpen, state, formAction, pending };
}

export function AssignmentForm({
  locationId,
  employees,
  assignment,
  today,
}: {
  locationId: string;
  employees: { id: string; name: string }[];
  assignment?: HouseAssignment;
  today: string;
}) {
  const f = useClosingForm(saveHouseAssignment);
  const key = assignment?.id ?? "new";
  if (!f.open)
    return assignment ? (
      <Button variant="ghost" size="sm" onClick={() => f.setOpen(true)}>
        <Pencil /> Edit
      </Button>
    ) : (
      <Button className="justify-self-start" onClick={() => f.setOpen(true)}>
        <Plus /> Add to team
      </Button>
    );
  return (
    <form action={f.formAction} className="grid gap-3 rounded-lg border bg-muted/30 p-4 basis-full" noValidate>
      <FormFeedback state={f.state} />
      <input type="hidden" name="location_id" value={locationId} />
      {assignment && <input type="hidden" name="id" value={assignment.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        {!assignment && (
          <FormField id={`ha-emp-${key}`} label="Employee" required error={fieldError(f.state, "employee_id")}>
            <NativeSelect name="employee_id" defaultValue="">
              <option value="">Choose…</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        )}
        <FormField id={`ha-type-${key}`} label="Type" required error={fieldError(f.state, "assignment_type")}>
          <NativeSelect name="assignment_type" defaultValue={assignment?.assignment_type ?? "regular"}>
            {ASSIGNMENT_TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id={`ha-role-${key}`} label="Role in the house">
          <NativeSelect name="team_role" defaultValue={assignment?.team_role ?? "member"}>
            {TEAM_ROLES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id={`ha-start-${key}`} label="Starts" required error={fieldError(f.state, "starts_on")}>
          <Input type="date" name="starts_on" defaultValue={assignment?.starts_on ?? today} />
        </FormField>
        <FormField id={`ha-end-${key}`} label="Ends" hint="Leave blank if ongoing. Needed for temporary." error={fieldError(f.state, "ends_on")}>
          <Input type="date" name="ends_on" defaultValue={assignment?.ends_on ?? ""} />
        </FormField>
        <FormField id={`ha-notes-${key}`} label="Notes" className="sm:col-span-2">
          <Input name="notes" defaultValue={assignment?.notes ?? ""} maxLength={500} />
        </FormField>
      </div>
      <div className="flex gap-2">
        <SubmitButton pending={f.pending}>Save</SubmitButton>
        <Button type="button" variant="ghost" onClick={() => f.setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function EndAssignment({ locationId, assignment, name, today }: { locationId: string; assignment: HouseAssignment; name: string; today: string }) {
  const [endsOn, setEndsOn] = useState(today < assignment.starts_on ? assignment.starts_on : today);
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="sm">
          <UserMinus /> End
        </Button>
      }
      title={`End ${name}'s assignment?`}
      description="The assignment is kept in the house's history. Shifts already rostered are not changed."
      confirmLabel="End assignment"
      onConfirm={async () => {
        const r = await endHouseAssignment(locationId, assignment.id, endsOn, reason);
        if (r.error) toast.error(r.error);
        else toast.success("Assignment ended");
      }}
    >
      <div className="grid gap-3 text-sm">
        <div className="grid gap-1">
          <label htmlFor={`end-date-${assignment.id}`} className="font-medium">
            Last day
          </label>
          <Input id={`end-date-${assignment.id}`} type="date" value={endsOn} min={assignment.starts_on} onChange={(e) => setEndsOn(e.target.value)} />
        </div>
        <div className="grid gap-1">
          <label htmlFor={`end-reason-${assignment.id}`} className="font-medium">
            Reason (optional)
          </label>
          <Input id={`end-reason-${assignment.id}`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} />
        </div>
      </div>
    </ConfirmDialog>
  );
}

export type Requirement = {
  id: string;
  label: string;
  days: number[];
  start_time: string;
  end_time: string;
  workers_required: number;
  notes: string | null;
  effective_from: string | null;
  effective_to: string | null;
};

export function RequirementForm({ locationId, requirement }: { locationId: string; requirement?: Requirement }) {
  const f = useClosingForm(saveStaffingRequirement);
  const key = requirement?.id ?? "new";
  if (!f.open)
    return requirement ? (
      <Button variant="ghost" size="sm" onClick={() => f.setOpen(true)}>
        <Pencil /> Edit
      </Button>
    ) : (
      <Button variant="outline" className="justify-self-start" onClick={() => f.setOpen(true)}>
        <Plus /> Add requirement
      </Button>
    );
  return (
    <form action={f.formAction} className="grid gap-3 rounded-lg border bg-muted/30 p-4 basis-full" noValidate>
      <FormFeedback state={f.state} />
      <input type="hidden" name="location_id" value={locationId} />
      {requirement && <input type="hidden" name="id" value={requirement.id} />}
      <div className="grid gap-3 sm:grid-cols-4">
        <FormField id={`hr-label-${key}`} label="Name" required className="sm:col-span-2" error={fieldError(f.state, "label")}>
          <Input name="label" defaultValue={requirement?.label ?? ""} placeholder="e.g. Morning, Active overnight" maxLength={60} />
        </FormField>
        <FormField id={`hr-workers-${key}`} label="Workers needed" required className="sm:col-span-2" error={fieldError(f.state, "workers_required")}>
          <Input type="number" name="workers_required" min={1} max={50} defaultValue={requirement?.workers_required ?? 1} />
        </FormField>
        <FormField id={`hr-start-${key}`} label="From" required error={fieldError(f.state, "start_time")}>
          <Input type="time" name="start_time" defaultValue={requirement ? shortTime(requirement.start_time) : ""} />
        </FormField>
        <FormField id={`hr-end-${key}`} label="To" required hint="Earlier than From = overnight." error={fieldError(f.state, "end_time")}>
          <Input type="time" name="end_time" defaultValue={requirement ? shortTime(requirement.end_time) : ""} />
        </FormField>
        <FormField id={`hr-from-${key}`} label="Applies from" hint="Optional.">
          <Input type="date" name="effective_from" defaultValue={requirement?.effective_from ?? ""} />
        </FormField>
        <FormField id={`hr-to-${key}`} label="Applies until" hint="Optional.">
          <Input type="date" name="effective_to" defaultValue={requirement?.effective_to ?? ""} />
        </FormField>
      </div>
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Days</legend>
        <div className="flex flex-wrap gap-3">
          {DAY_OPTIONS.map((d) => (
            <label key={d.value} className="flex items-center gap-1.5 text-sm">
              <input type="checkbox" name="days" value={d.value} defaultChecked={requirement ? requirement.days.includes(d.value) : d.value >= 1 && d.value <= 5} className="size-4 accent-primary" />
              {d.label}
            </label>
          ))}
        </div>
        {fieldError(f.state, "days") && <p className="text-sm text-destructive">{fieldError(f.state, "days")}</p>}
      </fieldset>
      <div className="flex gap-2">
        <SubmitButton pending={f.pending}>Save</SubmitButton>
        <Button type="button" variant="ghost" onClick={() => f.setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function DeleteRequirement({ locationId, requirement }: { locationId: string; requirement: Requirement }) {
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="sm">
          <Trash2 /> Remove<span className="sr-only"> {requirement.label}</span>
        </Button>
      }
      title={`Remove "${requirement.label}"?`}
      description="Coverage stops checking this window. Shifts are not changed."
      confirmLabel="Remove"
      destructive
      onConfirm={async () => {
        const r = await deleteStaffingRequirement(locationId, requirement.id);
        if (r.error) toast.error(r.error);
      }}
    />
  );
}
