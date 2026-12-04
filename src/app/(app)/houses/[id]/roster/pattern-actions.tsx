"use client";

import { cloneElement, useState } from "react";
import { CalendarClock, CalendarX, Pencil } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Input, NativeSelect } from "@/components/ui/input";
import type { Conflict } from "@/lib/actions";
import { changePattern, endPattern, extendPattern } from "../../roster-actions";

type Option = { id: string; name: string };
type Pattern = { id: string; title: string | null; ends_on: string; start_time: string; end_time: string; employee_id: string | null; required_workers: number | null };

function Field({ id, label, children }: { id: string; label: string; children: React.ReactElement<{ id?: string }> }) {
  return (
    <div className="grid gap-1 text-sm">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      {cloneElement(children, { id })}
    </div>
  );
}

export function ExtendPattern({ locationId, pattern, today }: { locationId: string; pattern: Pattern; today: string }) {
  const [until, setUntil] = useState("");
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="sm">
          <CalendarClock /> Extend
        </Button>
      }
      title="Extend this pattern"
      description="Adds shifts up to the new last date with the same worker and times. Conflicting dates stay open."
      confirmLabel="Add shifts"
      onConfirm={async () => {
        const r = await extendPattern(locationId, pattern.id, until);
        if (r.error) toast.error(r.error);
        else toast.success(r.message ?? "Extended");
      }}
    >
      <Field id={`ext-${pattern.id}`} label="New last date">
        <Input type="date" min={pattern.ends_on > today ? pattern.ends_on : today} value={until} onChange={(e) => setUntil(e.target.value)} />
      </Field>
    </ConfirmDialog>
  );
}

export function EndPattern({ locationId, pattern, today }: { locationId: string; pattern: Pattern; today: string }) {
  const [last, setLast] = useState(today);
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="sm">
          <CalendarX /> End early
        </Button>
      }
      title="End this pattern early"
      description="Cancels its upcoming shifts after the last date. Past, started and completed shifts are kept. Workers are told."
      confirmLabel="End pattern"
      destructive
      onConfirm={async () => {
        const r = await endPattern(locationId, pattern.id, last, reason);
        if (r.error) toast.error(r.error);
        else toast.success(r.message ?? "Ended");
      }}
    >
      <div className="grid gap-3">
        <Field id={`end-last-${pattern.id}`} label="Last day of shifts">
          <Input type="date" value={last} onChange={(e) => setLast(e.target.value)} />
        </Field>
        <Field id={`end-reason-${pattern.id}`} label="Reason (workers see this)">
          <Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </ConfirmDialog>
  );
}

/**
 * Change "this and future" (from a date or a given shift) or the whole
 * pattern. "This shift only" is the normal shift edit.
 */
export function ChangePattern({
  locationId,
  pattern,
  workers,
  canOverride,
  fromShift,
  defaultScope = "all",
  today,
  startOpen = false,
}: {
  locationId: string;
  pattern: Pattern;
  workers: Option[];
  canOverride: boolean;
  fromShift?: { id: string; label: string };
  defaultScope?: "future" | "all";
  today: string;
  startOpen?: boolean;
}) {
  const [scope, setScope] = useState<"future" | "all">(defaultScope);
  const [from, setFrom] = useState(today);
  const [st, setSt] = useState(pattern.start_time.slice(0, 5));
  const [et, setEt] = useState(pattern.end_time.slice(0, 5));
  const [worker, setWorker] = useState(pattern.employee_id ?? "");
  const [title, setTitle] = useState(pattern.title ?? "");
  const [needed, setNeeded] = useState(pattern.required_workers ?? 1);
  const [reason, setReason] = useState("");
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null);
  return (
    <ConfirmDialog
      defaultOpen={startOpen}
      trigger={
        <Button variant="ghost" size="sm">
          <Pencil /> Change
        </Button>
      }
      title="Change this pattern"
      description="Only upcoming shifts that haven't started are changed. Past, started, completed and cancelled shifts are never altered. Workers affected get one message each."
      confirmLabel="Apply changes"
      onConfirm={async () => {
        const changes: Record<string, unknown> = {};
        if (st !== pattern.start_time.slice(0, 5)) changes.start_time = st;
        if (et !== pattern.end_time.slice(0, 5)) changes.end_time = et;
        if (worker !== (pattern.employee_id ?? "")) changes.employee_id = worker || null;
        if (title.trim() && title !== (pattern.title ?? "")) changes.title = title.trim();
        if (needed !== (pattern.required_workers ?? 1)) changes.required_workers = needed;
        if (!Object.keys(changes).length) {
          toast.info("Nothing to change.");
          return;
        }
        if (reason.trim()) changes.override_reason = reason.trim();
        const r = await changePattern({
          location_id: locationId,
          recurrence_id: pattern.id,
          scope,
          from: scope === "future" && !fromShift ? from : undefined,
          shift_id: fromShift && scope === "future" ? fromShift.id : undefined,
          changes,
        });
        setConflicts(r.conflicts ?? null);
        if (r.error) toast.error(r.error);
        else toast.success(r.message ?? "Changed");
      }}
    >
      <div className="grid gap-3 text-sm">
        <fieldset className="grid gap-1.5">
          <legend className="mb-1 font-medium">Change</legend>
          <label className="flex items-center gap-2">
            <input type="radio" className="accent-primary" checked={scope === "future"} onChange={() => setScope("future")} />
            {fromShift ? `This shift (${fromShift.label}) and the ones after it` : "From a date onwards"}
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" className="accent-primary" checked={scope === "all"} onChange={() => setScope("all")} />
            The whole pattern (every upcoming shift)
          </label>
        </fieldset>
        {scope === "future" && !fromShift && (
          <Field id={`cp-from-${pattern.id}`} label="From">
            <Input type="date" min={today} value={from} onChange={(e) => setFrom(e.target.value)} />
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field id={`cp-st-${pattern.id}`} label="From time">
            <Input type="time" value={st} onChange={(e) => setSt(e.target.value)} />
          </Field>
          <Field id={`cp-et-${pattern.id}`} label="To time">
            <Input type="time" value={et} onChange={(e) => setEt(e.target.value)} />
          </Field>
        </div>
        <Field id={`cp-w-${pattern.id}`} label="Worker">
          <NativeSelect value={worker} onChange={(e) => setWorker(e.target.value)}>
            <option value="">Leave open</option>
            {workers.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field id={`cp-t-${pattern.id}`} label="Shift name">
            <Input value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} />
          </Field>
          <Field id={`cp-n-${pattern.id}`} label="Workers needed">
            <Input type="number" min={1} max={20} value={needed} onChange={(e) => setNeeded(Number(e.target.value) || 1)} />
          </Field>
        </div>
        {canOverride && (
          <Field id={`cp-r-${pattern.id}`} label="Override reason (only if there are conflicts)">
            <Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
          </Field>
        )}
        {conflicts && conflicts.length > 0 && (
          <ul className="list-disc pl-5 text-destructive">
            {conflicts.slice(0, 8).map((c, i) => (
              <li key={i}>{c.message}</li>
            ))}
          </ul>
        )}
      </div>
    </ConfirmDialog>
  );
}
