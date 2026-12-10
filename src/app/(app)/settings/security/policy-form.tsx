"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import type { ActionResult } from "@/lib/actions";
import { savePasskeyPolicy } from "./actions";

export function PasskeyPolicyForm({ everyone, privileged, timezone }: { everyone: string; privileged: string; timezone: string }) {
  const [state, action, pending] = useActionState<ActionResult, FormData>(savePasskeyPolicy, {});
  const today = new Date().toISOString().slice(0, 10);
  const inForce = (d: string) => Boolean(d) && d <= today;
  return (
    <form action={action} className="grid gap-4 text-sm">
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          id="privileged"
          label="High-access roles from"
          hint="People who can manage users, roles, settings, imports, the audit log or document review. Can be earlier than everyone else."
        >
          <Input type="date" name="privileged" defaultValue={privileged} disabled={inForce(privileged)} />
        </FormField>
        <FormField id="everyone" label="Everyone from" hint="All staff in this organisation.">
          <Input type="date" name="everyone" defaultValue={everyone} disabled={inForce(everyone)} />
        </FormField>
      </div>
      {(inForce(everyone) || inForce(privileged)) && (
        <>
          {inForce(everyone) && <input type="hidden" name="everyone" value={everyone} />}
          {inForce(privileged) && <input type="hidden" name="privileged" value={privileged} />}
          <p className="text-muted-foreground">A date that has already arrived can&apos;t be moved. Contact CareRoster support if you need it changed.</p>
        </>
      )}
      <p className="text-muted-foreground">
        Dates start at midnight ({timezone}) and must be between 1 and 30 days away, so people have notice. Everyone affected gets a notification. Until a date
        arrives nothing changes. Leave a date empty for no requirement.
      </p>
      {state.error && (
        <p role="alert" className="text-destructive">
          {state.error}
        </p>
      )}
      {state.message && <p role="status">{state.message}</p>}
      <Button type="submit" className="min-h-11 justify-self-start" disabled={pending}>
        {pending ? "Saving…" : "Save dates"}
      </Button>
    </form>
  );
}
