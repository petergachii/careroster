"use client";

import { useActionState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "sonner";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { WEEKDAYS } from "@/lib/domain";
import { formatDate } from "@/lib/format";
import type { ActionResult } from "@/lib/actions";
import { addAvailabilityWindow, addUnavailability, removeAvailabilityWindow, removeUnavailability } from "./actions";

export type AvailabilityData = {
  windows: { id: string; day: number; start: string; end: string }[];
  away: { id: string; kind: string; status: string; from: string; to: string; reason: string | null }[];
};

const ORDER = [1, 2, 3, 4, 5, 6, 0]; // Monday first

export function WeeklyAvailability({ employeeId, data, canEdit }: { employeeId: string; data: AvailabilityData; canEdit: boolean }) {
  const [state, action, pending] = useActionState(
    (prev: ActionResult | undefined, fd: FormData) => addAvailabilityWindow(employeeId, prev, fd),
    undefined,
  );
  const [removing, start] = useTransition();

  return (
    <div className="grid gap-4">
      <ul className="grid gap-1 text-sm">
        {ORDER.map((d) => {
          const rows = data.windows.filter((w) => w.day === d);
          return (
            <li key={d} className="grid grid-cols-[3rem_1fr] items-start gap-2 border-b py-2 last:border-0">
              <span className="font-medium">{WEEKDAYS[d]}</span>
              <span className="flex flex-wrap gap-2">
                {rows.length === 0 && <span className="text-muted-foreground">Not available</span>}
                {rows.map((w) => (
                  <span key={w.id} className="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-0.5">
                    {w.start}–{w.end}
                    {canEdit && (
                      <button
                        type="button"
                        className="rounded p-0.5 hover:bg-background"
                        aria-label={`Remove ${WEEKDAYS[d]} ${w.start} to ${w.end}`}
                        disabled={removing}
                        onClick={() =>
                          start(async () => {
                            const r = await removeAvailabilityWindow(employeeId, w.id);
                            if (r.error) toast.error(r.error);
                          })
                        }
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    )}
                  </span>
                ))}
              </span>
            </li>
          );
        })}
      </ul>
      {canEdit && (
        <form action={action} className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]" noValidate>
          <FormField id={`day-${employeeId}`} label="Day">
            <NativeSelect name="day_of_week" defaultValue="1">
              {ORDER.map((d) => (
                <option key={d} value={d}>
                  {WEEKDAYS[d]}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField id={`from-${employeeId}`} label="From" error={fieldError(state, "start_time")}>
            <Input name="start_time" type="time" defaultValue="09:00" />
          </FormField>
          <FormField id={`to-${employeeId}`} label="Until" hint="Use 24:00 for midnight" error={fieldError(state, "end_time")}>
            <Input name="end_time" defaultValue="17:00" pattern="([01]\d|2[0-3]):[0-5]\d|24:00" inputMode="numeric" placeholder="HH:MM" />
          </FormField>
          <SubmitButton pending={pending} variant="outline" className="sm:mb-[1.4rem]">
            Add time
          </SubmitButton>
          <div className="sm:col-span-4">
            <FormFeedback state={state?.error ? state : undefined} />
          </div>
        </form>
      )}
      <p className="text-xs text-muted-foreground">
        Times are in your organisation&apos;s time zone. For overnight availability, add the evening and the early morning of the next day separately.
      </p>
    </div>
  );
}

export function TimeAway({ employeeId, data, canEdit, canRemoveApproved }: { employeeId: string; data: AvailabilityData; canEdit: boolean; canRemoveApproved: boolean }) {
  const [state, action, pending] = useActionState(
    (prev: ActionResult | undefined, fd: FormData) => addUnavailability(employeeId, prev, fd),
    undefined,
  );
  const [removing, start] = useTransition();
  return (
    <div className="grid gap-4">
      {data.away.length === 0 ? (
        <p className="text-sm text-muted-foreground">No upcoming leave or unavailable dates.</p>
      ) : (
        <ul className="grid gap-2">
          {data.away.map((u) => {
            const removable = canEdit && (canRemoveApproved || u.status === "pending" || u.kind === "unavailable");
            return (
              <li key={u.id} className="flex items-start justify-between gap-3 rounded-lg border p-3 text-sm">
                <div className="grid gap-0.5">
                  <span className="font-medium">
                    {formatDate(u.from)}
                    {u.to !== u.from && ` – ${formatDate(u.to)}`}
                  </span>
                  <span className="flex items-center gap-2 text-muted-foreground">
                    {u.kind === "leave" ? "Leave" : "Unavailable"} <StatusBadge value={u.status} />
                  </span>
                  {u.reason && <span className="text-muted-foreground">{u.reason}</span>}
                </div>
                {removable && (
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Remove"
                    disabled={removing}
                    onClick={() =>
                      start(async () => {
                        const r = await removeUnavailability(employeeId, u.id);
                        if (r.error) toast.error(r.error);
                      })
                    }
                  >
                    <Trash2 />
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {canEdit && (
        <form action={action} className="grid gap-3 rounded-lg border bg-muted/30 p-4" noValidate>
          <div className="grid gap-3 sm:grid-cols-3">
            <FormField id={`kind-${employeeId}`} label="Type">
              <NativeSelect name="kind" defaultValue="unavailable">
                <option value="unavailable">Unavailable</option>
                <option value="leave">Leave request</option>
              </NativeSelect>
            </FormField>
            <FormField id={`ufrom-${employeeId}`} label="From" error={fieldError(state, "from")}>
              <Input name="from" type="date" />
            </FormField>
            <FormField id={`uto-${employeeId}`} label="To (inclusive)" error={fieldError(state, "to")}>
              <Input name="to" type="date" />
            </FormField>
          </div>
          <FormField id={`ureason-${employeeId}`} label="Reason" hint="Optional. Leave requests are sent to your coordinator for approval.">
            <Input name="reason" />
          </FormField>
          <FormFeedback state={state} />
          <SubmitButton pending={pending} variant="outline" size="sm" className="justify-self-start">
            Save
          </SubmitButton>
        </form>
      )}
    </div>
  );
}
