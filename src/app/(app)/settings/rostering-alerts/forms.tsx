"use client";

import { useActionState, useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import { saveAlertSettings, saveRecipients } from "./actions";

export type Candidate = { user_id: string; full_name: string; role_name: string; can_allocate: boolean; can_view: boolean };
export type Recipient = { user_id: string; tier: Tier; location_id: string | null };
type Tier = "primary" | "secondary" | "backup" | "management";

const TIERS: { tier: Tier; label: string; hint: string }[] = [
  { tier: "primary", label: "Primary", hint: "Alerted first. Usually the rostering coordinator." },
  { tier: "secondary", label: "Secondary", hint: "Alerted if nobody responds in time." },
  { tier: "backup", label: "Backup", hint: "Alerted next, e.g. the on-call coordinator." },
  { tier: "management", label: "Management", hint: "Last. Reminded until someone takes it, for urgent shifts." },
];

const select = "h-11 rounded-md border bg-background px-3 text-sm";

export function RecipientsForm({ candidates, locations, initial }: { candidates: Candidate[]; locations: { id: string; name: string }[]; initial: Recipient[] }) {
  const [rows, setRows] = useState<Recipient[]>(initial);
  const [pending, start] = useTransition();
  const name = (id: string) => candidates.find((c) => c.user_id === id)?.full_name ?? "Former member";

  return (
    <div className="grid gap-6 text-sm">
      {TIERS.map(({ tier, label, hint }) => {
        const eligible = candidates.filter((c) => c.can_allocate || (tier === "management" && c.can_view));
        const mine = rows.map((r, i) => ({ r, i })).filter(({ r }) => r.tier === tier);
        return (
          <fieldset key={tier} className="grid gap-2">
            <legend className="font-medium">{label}</legend>
            <p className="text-muted-foreground">{hint}</p>
            {mine.length === 0 && <p className="text-muted-foreground italic">Nobody: this step is skipped.</p>}
            {mine.map(({ r, i }) => (
              <div key={i} className="flex flex-wrap items-center gap-2">
                <select
                  aria-label={`${label} person`}
                  className={select}
                  value={r.user_id}
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, user_id: e.target.value } : x)))}
                >
                  {!eligible.some((c) => c.user_id === r.user_id) && <option value={r.user_id}>{name(r.user_id)}</option>}
                  {eligible.map((c) => (
                    <option key={c.user_id} value={c.user_id}>
                      {c.full_name} ({c.role_name})
                    </option>
                  ))}
                </select>
                <select
                  aria-label={`${label} house`}
                  className={select}
                  value={r.location_id ?? ""}
                  onChange={(e) => setRows(rows.map((x, j) => (j === i ? { ...x, location_id: e.target.value || null } : x)))}
                >
                  <option value="">All houses</option>
                  {locations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} only
                    </option>
                  ))}
                </select>
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${name(r.user_id)}`} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  <Trash2 />
                </Button>
              </div>
            ))}
            {eligible.length > 0 && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="justify-self-start"
                onClick={() => setRows([...rows, { user_id: eligible[0].user_id, tier, location_id: null }])}
              >
                <Plus /> Add {label.toLowerCase()} contact
              </Button>
            )}
          </fieldset>
        );
      })}
      <p className="text-muted-foreground">
        A house-only contact replaces the all-houses contacts at that step for that house. Each person&apos;s access is checked again whenever an alert is sent.
        If nobody is set up at all, everyone who can allocate workers at the house is alerted.
      </p>
      <Button
        className="min-h-11 justify-self-start"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await saveRecipients(rows);
            if (r.error) toast.error(r.error);
            else toast.success(r.message ?? "Saved");
          })
        }
      >
        {pending ? "Saving…" : "Save recipients"}
      </Button>
    </div>
  );
}

export type AlertSettings = {
  critical_window_hours: number;
  critical_response_minutes: number;
  high_response_minutes: number;
  management_repeat_minutes: number;
  phone_threshold_hours: number;
  rostering_phone: string | null;
};

export function AlertSettingsForm({ initial }: { initial: AlertSettings }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(saveAlertSettings, {});
  const num = (name: keyof AlertSettings, label: string, hint: string, min: number, max: number) => (
    <FormField id={name} label={label} hint={hint}>
      <Input type="number" name={name} min={min} max={max} defaultValue={String(initial[name] ?? "")} required inputMode="numeric" />
    </FormField>
  );
  return (
    <form action={action} className="grid gap-4 text-sm">
      <div className="grid gap-4 sm:grid-cols-2">
        {num("critical_window_hours", "Urgent if the shift starts within (hours)", "Closer than this, a vacancy is urgent.", 1, 72)}
        {num("critical_response_minutes", "Urgent: escalate after (minutes)", "Time each step has to respond.", 2, 60)}
        {num("high_response_minutes", "Not urgent: escalate after (minutes)", "Time each step has to respond.", 5, 240)}
        {num("management_repeat_minutes", "Remind management every (minutes)", "For urgent vacancies nobody has taken.", 10, 240)}
        {num("phone_threshold_hours", "Ask workers to phone too within (hours)", "0 turns this off.", 0, 24)}
        <FormField id="rostering_phone" label="Rostering phone number" hint="Shown to workers who need to phone. Leave empty to use the organisation's number.">
          <Input type="tel" name="rostering_phone" defaultValue={initial.rostering_phone ?? ""} maxLength={20} />
        </FormField>
      </div>
      {state.error && (
        <p role="alert" className="text-destructive">
          {state.error}
        </p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      <Button type="submit" className="min-h-11 justify-self-start" disabled={pending}>
        {pending ? "Saving…" : "Save timings"}
      </Button>
    </form>
  );
}
