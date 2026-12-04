"use client";

import { useMemo, useState, useTransition } from "react";
import { CalendarPlus, Eye, Send } from "lucide-react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { DAY_OPTIONS } from "@/lib/houses";
import { previewPattern, publishPattern, type PatternInput, type PreviewRow } from "../../roster-actions";

type Option = { id: string; name: string };

/** New recurring pattern: fill in, preview the dates and conflicts, then publish. */
export function PatternForm({
  locationId,
  team,
  others,
  supportTypes,
  today,
  canOverride,
  timeZone,
}: {
  locationId: string;
  team: Option[];
  others: Option[];
  supportTypes: Option[];
  today: string;
  canOverride: boolean;
  timeZone: string;
}) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({
    employee_id: "",
    title: "",
    support_type_id: supportTypes[0]?.id ?? "",
    frequency: "weekly" as "daily" | "weekly" | "fortnightly",
    days: [1, 2, 3, 4, 5] as number[],
    start_time: "",
    end_time: "",
    starts_on: today,
    ends_on: "",
    required_workers: 1,
    override_reason: "",
  });
  const [preview, setPreview] = useState<{ key: string; rows: PreviewRow[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const input: PatternInput = {
    location_id: locationId,
    employee_id: v.employee_id || null,
    title: v.title,
    support_type_id: v.support_type_id || null,
    frequency: v.frequency,
    days: v.frequency === "daily" ? [] : v.days,
    start_time: v.start_time,
    end_time: v.end_time,
    starts_on: v.starts_on,
    ends_on: v.ends_on,
    required_workers: Number(v.required_workers) || 1,
  };
  const key = JSON.stringify(input);
  const fresh = preview?.key === key;
  const set = <K extends keyof typeof v>(k: K, val: (typeof v)[K]) => setV((x) => ({ ...x, [k]: val }));
  const conflicted = useMemo(() => (fresh ? preview!.rows.filter((r) => r.conflicts.length) : []), [fresh, preview]);
  const fmt = (iso: string, opts: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-AU", { timeZone, ...opts }).format(new Date(iso));

  if (!open)
    return (
      <Button className="justify-self-start" onClick={() => setOpen(true)}>
        <CalendarPlus /> New recurring pattern
      </Button>
    );

  return (
    <div className="grid gap-4 rounded-lg border bg-muted/30 p-4">
      <p className="text-sm font-medium">New recurring pattern</p>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <FormField id="pf-worker" label="Worker" hint="Leave open to fill later.">
          <NativeSelect value={v.employee_id} onChange={(e) => set("employee_id", e.target.value)}>
            <option value="">Leave open</option>
            {team.length > 0 && (
              <optgroup label="House team">
                {team.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </optgroup>
            )}
            {others.length > 0 && (
              <optgroup label="Other employees">
                {others.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </optgroup>
            )}
          </NativeSelect>
        </FormField>
        <FormField id="pf-title" label="Shift name" hint="e.g. Morning, Active overnight">
          <Input value={v.title} maxLength={120} onChange={(e) => set("title", e.target.value)} />
        </FormField>
        <FormField id="pf-type" label="Shift type">
          <NativeSelect value={v.support_type_id} onChange={(e) => set("support_type_id", e.target.value)}>
            {supportTypes.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id="pf-needed" label="Workers needed">
          <Input type="number" min={1} max={20} value={v.required_workers} onChange={(e) => set("required_workers", Number(e.target.value))} />
        </FormField>
        <FormField id="pf-start" label="From" required>
          <Input type="time" value={v.start_time} onChange={(e) => set("start_time", e.target.value)} />
        </FormField>
        <FormField id="pf-end" label="To" required hint="Earlier than From = overnight.">
          <Input type="time" value={v.end_time} onChange={(e) => set("end_time", e.target.value)} />
        </FormField>
        <FormField id="pf-first" label="First date" required>
          <Input type="date" min={today} value={v.starts_on} onChange={(e) => set("starts_on", e.target.value)} />
        </FormField>
        <FormField id="pf-last" label="Last date" required hint="Up to a year. Extend later.">
          <Input type="date" min={v.starts_on} value={v.ends_on} onChange={(e) => set("ends_on", e.target.value)} />
        </FormField>
        <FormField id="pf-freq" label="Repeats">
          <NativeSelect value={v.frequency} onChange={(e) => set("frequency", e.target.value as typeof v.frequency)}>
            <option value="weekly">Every week</option>
            <option value="fortnightly">Every second week</option>
            <option value="daily">Every day</option>
          </NativeSelect>
        </FormField>
        {v.frequency !== "daily" && (
          <fieldset className="grid gap-2 sm:col-span-2 lg:col-span-3">
            <legend className="mb-1 text-sm font-medium">On</legend>
            <div className="flex flex-wrap gap-3">
              {DAY_OPTIONS.map((d) => (
                <label key={d.value} className="flex items-center gap-1.5 text-sm">
                  <input
                    type="checkbox"
                    className="size-4 accent-primary"
                    checked={v.days.includes(d.value)}
                    onChange={(e) => set("days", e.target.checked ? [...v.days, d.value] : v.days.filter((x) => x !== d.value))}
                  />
                  {d.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="outline"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await previewPattern(input);
              if (r.error || !r.data) return setError(r.error ?? "Couldn't preview.");
              setPreview({ key, rows: r.data });
            })
          }
        >
          <Eye /> Preview
        </Button>
        <Button variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>

      {fresh && preview && (
        <div className="grid gap-3">
          <p className="text-sm">
            <strong>{preview.rows.length}</strong> shifts
            {conflicted.length > 0 && (
              <>
                , <strong>{conflicted.length}</strong> with conflicts. Those stay open for someone else unless you give an override reason.
              </>
            )}
          </p>
          <ul className="grid max-h-72 gap-1 overflow-auto rounded-md border bg-background p-2 text-sm">
            {preview.rows.map((r) => (
              <li key={r.starts_at} className="flex flex-wrap items-center justify-between gap-2 border-b py-1 last:border-0">
                <span className="tabular-nums">
                  {fmt(r.starts_at, { weekday: "short", day: "numeric", month: "short" })} · {fmt(r.starts_at, { hour: "numeric", minute: "2-digit" })}–
                  {fmt(r.ends_at, { hour: "numeric", minute: "2-digit" })}
                </span>
                {r.conflicts.length ? (
                  <span className="text-right text-destructive">{r.conflicts.map((c) => c.message).join("; ")}</span>
                ) : (
                  <StatusBadge tone="success">OK</StatusBadge>
                )}
              </li>
            ))}
          </ul>
          {conflicted.length > 0 && canOverride && (
            <FormField id="pf-override" label="Override reason (optional)" hint="Assigns the worker on conflicting dates too. Recorded against each shift.">
              <Input value={v.override_reason} maxLength={500} onChange={(e) => set("override_reason", e.target.value)} />
            </FormField>
          )}
          <div>
            <Button
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setError(null);
                  const r = await publishPattern({ ...input, override_reason: v.override_reason || undefined });
                  if (r.error) return setError(r.error);
                  toast.success(r.message ?? "Published");
                  setPreview(null);
                  setOpen(false);
                })
              }
            >
              <Send /> Publish {preview.rows.length} shifts
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
