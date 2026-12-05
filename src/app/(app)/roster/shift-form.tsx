"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { Controller, useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Search } from "lucide-react";
import { ConflictList } from "@/components/conflict-list";
import { FormFeedback, SubmitButton } from "@/components/form-bits";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/actions";
import { WEEKDAYS } from "@/lib/domain";
import { AU_STATES } from "@/lib/validation/organisation";
import { shiftHours, shiftSchema, type Shift, type ShiftInput } from "@/lib/validation/shift";
import { saveShift } from "./actions";

export type ParticipantOption = {
  id: string;
  name: string;
  address_line1: string | null;
  suburb: string | null;
  state: string | null;
  postcode: string | null;
};

export type ShiftFormOptions = {
  supportTypes: { id: string; name: string; active: boolean; defaultWorkers: number }[];
  locations: { id: string; name: string; active: boolean; address_line1: string | null; suburb: string | null; state: string | null; postcode: string | null }[];
  contacts: { id: string; name: string }[];
  /** True for location-limited staff: every shift needs one of their locations. */
  locationRequired?: boolean;
};

export function ShiftForm({
  shiftId,
  defaultValues,
  participants,
  options,
  canOverride,
  isDraft,
  employeeNames,
}: {
  shiftId: string | null;
  defaultValues: ShiftInput;
  participants: ParticipantOption[];
  options: ShiftFormOptions;
  canOverride: boolean;
  isDraft: boolean;
  employeeNames: Record<string, string>;
}) {
  const [pending, start] = useTransition();
  const [result, setResult] = useState<ActionResult>();
  const [search, setSearch] = useState("");
  const { register, handleSubmit, control, setValue, setError, formState } = useForm<ShiftInput, unknown, Shift>({
    resolver: zodResolver(shiftSchema),
    defaultValues,
  });
  const e = (k: keyof ShiftInput) => formState.errors[k]?.message as string | undefined;

  const [startTime, endTime, repeat, repeatEnd, selected, locationId] = useWatch({
    control,
    name: ["start_time", "end_time", "repeat", "repeat_end", "participant_ids", "service_location_id"],
  });
  // Inactive support types/locations stay selectable only if this shift already uses them.
  const supportTypes = options.supportTypes.filter((t) => t.active || t.id === defaultValues.support_type_id);
  const locations = options.locations.filter((l) => l.active || l.id === defaultValues.service_location_id);
  const chosenLocation = options.locations.find((l) => l.id === locationId);
  const hours = startTime && endTime && startTime !== endTime ? shiftHours(startTime, endTime) : null;
  const overnight = Boolean(startTime && endTime && endTime <= startTime);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? participants.filter((p) => p.name.toLowerCase().includes(q)) : participants;
  }, [participants, search]);

  const applyAddress = (p: ParticipantOption) => {
    setValue("address_line1", p.address_line1 ?? "");
    setValue("suburb", p.suburb ?? "");
    setValue("state", p.state ?? "");
    setValue("postcode", p.postcode ?? "");
    setValue("location_name", `${p.name}'s home`);
  };

  const onSubmit = handleSubmit((values) => {
    start(async () => {
      const r = (await saveShift(shiftId, values as ShiftInput)) ?? {};
      setResult(r);
      for (const [k, m] of Object.entries(r.fieldErrors ?? {})) if (m?.[0]) setError(k as keyof ShiftInput, { message: m[0] });
    });
  });

  return (
    <form onSubmit={onSubmit} className="grid gap-8" noValidate>
      {result?.conflicts ? (
        <Alert>
          <AlertTitle>Moving this shift creates conflicts for allocated workers</AlertTitle>
          <AlertDescription className="grid gap-3">
            <ConflictList conflicts={result.conflicts} names={employeeNames} />
            {canOverride ? (
              <FormField id="override_reason" label="Override reason" hint="Recorded on each affected allocation and in the audit log.">
                <Textarea {...register("override_reason")} rows={2} />
              </FormField>
            ) : (
              <p>Change the time, remove the affected workers first, or ask an administrator to make this change.</p>
            )}
          </AlertDescription>
        </Alert>
      ) : (
        <FormFeedback state={result?.error ? result : undefined} />
      )}

      <fieldset className="grid gap-5">
        <legend className="mb-1 text-sm font-semibold">Shift</legend>
        <div className="grid gap-5 sm:grid-cols-[2fr_1fr]">
          <FormField id="title" label="Title" required error={e("title")}>
            <Input {...register("title")} placeholder="e.g. Morning routine" />
          </FormField>
          <FormField id="support_type_id" label="Support type" required error={e("support_type_id")}>
            <NativeSelect
              {...register("support_type_id", {
                onChange: (ev) => {
                  const t = options.supportTypes.find((x) => x.id === ev.target.value);
                  if (t && !shiftId) setValue("required_workers", t.defaultWorkers);
                },
              })}
            >
              <option value="">Choose…</option>
              {supportTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </div>
        <div className="grid gap-5 sm:grid-cols-4">
          <FormField id="date" label={repeat === "none" ? "Date" : "First date"} required error={e("date")}>
            <Input {...register("date")} type="date" />
          </FormField>
          <FormField id="start_time" label="Start" required error={e("start_time")}>
            <Input {...register("start_time")} type="time" step={300} />
          </FormField>
          <FormField
            id="end_time"
            label="Finish"
            required
            error={e("end_time")}
            hint={hours ? `${hours.toFixed(hours % 1 ? 2 : 0)} h${overnight ? ", finishes next day" : ""}` : undefined}
          >
            <Input {...register("end_time")} type="time" step={300} />
          </FormField>
          <FormField id="required_workers" label="Workers needed" error={e("required_workers")}>
            <Input {...register("required_workers")} type="number" min={1} max={20} />
          </FormField>
        </div>
        {!shiftId ? (
          <FormField id="status" label="Visibility" hint="Drafts aren't visible to workers and can be deleted.">
            <NativeSelect {...register("status")} className="sm:max-w-xs">
              <option value="open">Publish now</option>
              <option value="draft">Save as draft</option>
            </NativeSelect>
          </FormField>
        ) : (
          isDraft && (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" className="size-4" onChange={(ev) => setValue("status", ev.target.checked ? "open" : "draft")} />
              Publish this draft when saving
            </label>
          )
        )}
      </fieldset>

      {!shiftId && (
        <fieldset className="grid gap-4">
          <legend className="mb-1 text-sm font-semibold">Repeat</legend>
          <NativeSelect {...register("repeat")} className="sm:max-w-xs" aria-label="Repeat">
            <option value="none">Does not repeat</option>
            <option value="daily">Every day</option>
            <option value="weekly">Every week</option>
            <option value="fortnightly">Every fortnight</option>
          </NativeSelect>
          {(repeat === "weekly" || repeat === "fortnightly") && (
            <Controller
              control={control}
              name="by_weekday"
              render={({ field }) => (
                <div role="group" aria-label="Repeat on" className="flex flex-wrap gap-2">
                  {WEEKDAYS.map((d, i) => {
                    const on = (field.value ?? []).map(Number).includes(i);
                    return (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={on}
                        onClick={() => field.onChange(on ? field.value!.filter((x) => Number(x) !== i) : [...(field.value ?? []), i])}
                        className={`h-9 w-12 rounded-md border text-sm ${on ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-accent"}`}
                      >
                        {d}
                      </button>
                    );
                  })}
                </div>
              )}
            />
          )}
          {e("by_weekday") && <p className="text-sm text-destructive">{e("by_weekday")}</p>}
          {repeat !== "none" && (
            <div className="flex flex-wrap items-end gap-3">
              <NativeSelect {...register("repeat_end")} className="w-auto" aria-label="Series ends">
                <option value="until">Until</option>
                <option value="count">Number of shifts</option>
              </NativeSelect>
              {repeatEnd === "until" ? (
                <Input {...register("until")} type="date" className="w-auto" aria-label="Last date" />
              ) : (
                <Input {...register("count")} type="number" min={1} max={366} className="w-28" aria-label="Number of shifts" />
              )}
              {e("until") && <p className="w-full text-sm text-destructive">{e("until")}</p>}
            </div>
          )}
        </fieldset>
      )}

      <fieldset className="grid gap-3">
        <legend className="mb-1 text-sm font-semibold">Participants</legend>
        {participants.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No active participants yet. <Link href="/participants/new" className="text-primary underline underline-offset-2">Add one</Link>.
          </p>
        ) : (
          <>
            {participants.length > 8 && (
              <div className="relative sm:max-w-xs">
                <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
                <Input value={search} onChange={(ev) => setSearch(ev.target.value)} placeholder="Find a participant" className="pl-9" aria-label="Find a participant" />
              </div>
            )}
            <Controller
              control={control}
              name="participant_ids"
              render={({ field }) => (
                <ul className="grid max-h-64 gap-1 overflow-y-auto rounded-lg border p-2 sm:grid-cols-2">
                  {shown.map((p) => {
                    const checked = (field.value ?? []).includes(p.id);
                    return (
                      <li key={p.id} className="flex items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-muted/50">
                        <label className="flex flex-1 items-center gap-2 text-sm">
                          <input
                            type="checkbox"
                            className="size-4"
                            checked={checked}
                            onChange={() => field.onChange(checked ? field.value!.filter((x) => x !== p.id) : [...(field.value ?? []), p.id])}
                          />
                          {p.name}
                        </label>
                        {checked && p.address_line1 && (
                          <button type="button" className="text-xs text-primary hover:underline" onClick={() => applyAddress(p)}>
                            Use address
                          </button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            />
            <p className="text-sm text-muted-foreground">{(selected ?? []).length} selected. Choose several for a group activity.</p>
          </>
        )}
      </fieldset>

      <fieldset className="grid gap-5">
        <legend className="mb-1 text-sm font-semibold">Location</legend>
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField
            id="service_location_id"
            label="Service location"
            hint={
              options.locationRequired
                ? "Your access is limited to these locations, so choose one."
                : "Branch, SIL home or program this shift belongs to (optional)."
            }
            error={e("service_location_id")}
          >
            <NativeSelect {...register("service_location_id")}>
              {!options.locationRequired && <option value="">None</option>}
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          <FormField id="contact_user_id" label="Contact person" hint="The coordinator workers contact about this shift." error={e("contact_user_id")}>
            <NativeSelect {...register("contact_user_id")}>
              <option value="">Not set</option>
              {options.contacts.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </NativeSelect>
          </FormField>
        </div>
        {chosenLocation?.address_line1 && (
          <div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setValue("location_name", chosenLocation.name);
                setValue("address_line1", chosenLocation.address_line1 ?? "");
                setValue("suburb", chosenLocation.suburb ?? "");
                setValue("state", chosenLocation.state ?? "");
                setValue("postcode", chosenLocation.postcode ?? "");
              }}
            >
              Use {chosenLocation.name}&apos;s address
            </Button>
          </div>
        )}
        <div className="grid gap-5 sm:grid-cols-2">
          <FormField id="location_name" label="Location name" error={e("location_name")}>
            <Input {...register("location_name")} placeholder="e.g. Participant's home, Day centre" />
          </FormField>
          <FormField id="address_line1" label="Street address" error={e("address_line1")}>
            <Input {...register("address_line1")} />
          </FormField>
        </div>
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
      </fieldset>

      <fieldset className="grid gap-5">
        <legend className="mb-1 text-sm font-semibold">Notes</legend>
        <FormField id="description" label="Shift description" hint="Visible to the allocated worker." error={e("description")}>
          <Textarea {...register("description")} rows={3} />
        </FormField>
        <FormField id="internal_notes" label="Internal scheduling notes" hint="Only administrators and coordinators can see these." error={e("internal_notes")}>
          <Textarea {...register("internal_notes")} rows={2} />
        </FormField>
      </fieldset>

      <div className="flex gap-2">
        <SubmitButton pending={pending}>{shiftId ? "Save changes" : repeat !== "none" ? "Create shifts" : "Create shift"}</SubmitButton>
        <Button asChild variant="ghost">
          <Link href={shiftId ? `/roster/shifts/${shiftId}` : "/roster"}>Cancel</Link>
        </Button>
      </div>
    </form>
  );
}
