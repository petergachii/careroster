"use client";

import { useActionState } from "react";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { ROLE_LABELS, ROLES } from "@/lib/auth/permissions";
import { inviteUser } from "../actions";
import { CopyLink } from "./copy-link";

export function InviteForm({
  employeeId,
  defaultEmail,
  defaultRole = "coordinator",
  lockEmail = false,
}: {
  employeeId?: string;
  defaultEmail?: string;
  defaultRole?: (typeof ROLES)[number];
  lockEmail?: boolean;
}) {
  const [state, action, pending] = useActionState(inviteUser, undefined);
  return (
    <div className="grid gap-4">
      <form action={action} className="grid items-start gap-4 sm:grid-cols-[2fr_1fr_auto]" noValidate>
        {employeeId && <input type="hidden" name="employee_id" value={employeeId} />}
        <FormField id={`invite-email-${employeeId ?? "new"}`} label="Email" error={fieldError(state, "email")}>
          <Input name="email" type="email" defaultValue={defaultEmail} readOnly={lockEmail} required />
        </FormField>
        <FormField id={`invite-role-${employeeId ?? "new"}`} label="Role" error={fieldError(state, "role")}>
          <NativeSelect name="role" defaultValue={defaultRole}>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABELS[r]}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <SubmitButton pending={pending} className="sm:mt-[1.375rem]">
          Create invitation
        </SubmitButton>
      </form>
      <FormFeedback state={state} />
      {state?.data?.link && <CopyLink link={state.data.link} />}
    </div>
  );
}
