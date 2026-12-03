"use client";

import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { ActionResult } from "@/lib/actions";

export function FormFeedback({ state }: { state: ActionResult | undefined }) {
  if (state?.error)
    return (
      <Alert variant="destructive">
        <CircleAlert aria-hidden />
        <AlertDescription>{state.error}</AlertDescription>
      </Alert>
    );
  if (state?.message)
    return (
      <Alert variant="success">
        <CircleCheck aria-hidden />
        <AlertDescription>{state.message}</AlertDescription>
      </Alert>
    );
  return null;
}

export function SubmitButton({
  pending,
  children,
  ...props
}: { pending: boolean; children: React.ReactNode } & React.ComponentProps<typeof Button>) {
  return (
    <Button type="submit" disabled={pending} {...props}>
      {pending && <Loader2 className="animate-spin" aria-hidden />}
      {children}
    </Button>
  );
}

export const fieldError = (s: ActionResult | undefined, k: string) => s?.fieldErrors?.[k]?.[0];
