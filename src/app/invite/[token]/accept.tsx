"use client";

import { useActionState } from "react";
import { FormFeedback, SubmitButton } from "@/components/form-bits";
import { acceptInvitation } from "./actions";

export function AcceptInvitation({ token }: { token: string }) {
  const [state, action, pending] = useActionState(acceptInvitation, undefined);
  return (
    <form action={action} className="grid gap-4">
      <input type="hidden" name="token" value={token} />
      <FormFeedback state={state} />
      <SubmitButton pending={pending}>Accept invitation</SubmitButton>
    </form>
  );
}
