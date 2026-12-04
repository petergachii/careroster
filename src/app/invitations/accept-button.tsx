"use client";

import { useActionState } from "react";
import { FormFeedback, SubmitButton } from "@/components/form-bits";
import { acceptInvitationById } from "./actions";

export function AcceptInvitationButton({ id, organisationName }: { id: string; organisationName: string }) {
  const [state, action, pending] = useActionState(acceptInvitationById, undefined);
  return (
    <form action={action} className="grid gap-3">
      <input type="hidden" name="invitation" value={id} />
      <FormFeedback state={state} />
      <SubmitButton pending={pending}>Join {organisationName}</SubmitButton>
    </form>
  );
}
