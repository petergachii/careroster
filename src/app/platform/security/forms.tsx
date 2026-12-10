"use client";

import { useActionState, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import type { ActionResult } from "@/lib/actions";
import { platformResetPasskey, setPlatformPasskeyPolicy } from "../actions";

function Result({ state }: { state: ActionResult }) {
  if (state.error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {state.error}
      </p>
    );
  if (state.message) return <p role="status" className="text-sm">{state.message}</p>;
  return null;
}

export function PlatformPasskeyForm({ date, minutes, canEdit }: { date: string; minutes: number; canEdit: boolean }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(setPlatformPasskeyPolicy, {});
  const inForce = Boolean(date) && date <= new Date().toISOString().slice(0, 10);
  return (
    <form action={action} className="grid gap-4 text-sm">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField id="date" label="Passkey required from (UTC)" hint="Between 1 and 30 days away. Can't be changed once it arrives.">
          <Input type="date" name="date" defaultValue={date} disabled={!canEdit || inForce} />
        </FormField>
        <FormField id="minutes" label="Confirmation window (minutes)" hint="5 to 60. After this, high-impact changes ask for the passkey again.">
          <Input type="number" name="minutes" min={5} max={60} defaultValue={minutes} disabled={!canEdit} />
        </FormField>
      </div>
      {inForce && <input type="hidden" name="date" value={date} />}
      <Result state={state} />
      {canEdit && (
        <Button type="submit" className="min-h-11 justify-self-start" disabled={pending}>
          {pending ? "Saving…" : "Save"}
        </Button>
      )}
    </form>
  );
}

export function PlatformResetForm() {
  const [email, setEmail] = useState("");
  const [reason, setReason] = useState("");
  const [includeTotp, setIncludeTotp] = useState(false);
  const [state, setState] = useState<ActionResult>({});
  const [pending, start] = useTransition();
  return (
    <form
      className="grid gap-4 text-sm"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => setState(await platformResetPasskey({ email, reason, includeTotp })));
      }}
    >
      <p className="text-muted-foreground">
        For people their organisation can&apos;t help (for example the only administrator). Confirm who they are through a channel you already trust before resetting;
        never because of an email alone. This removes their passkeys, ends every session and is logged. It doesn&apos;t give anyone access.
      </p>
      <FormField id="reset-email" label="Their sign-in email">
        <Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </FormField>
      <FormField id="reset-reason" label="Reason" hint="At least 10 characters, including how you confirmed who they are.">
        <Textarea value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} />
      </FormField>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={includeTotp} onChange={(e) => setIncludeTotp(e.target.checked)} /> Also remove their authenticator app
      </label>
      <Result state={state} />
      <Button type="submit" variant="destructive" className="min-h-11 justify-self-start" disabled={pending}>
        {pending ? "Resetting…" : "Reset passkey"}
      </Button>
    </form>
  );
}
