"use client";

import { useActionState } from "react";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import type { RoleOption } from "./member-actions";
import { inviteUser } from "../actions";
import { CopyLink } from "./copy-link";

export function InviteForm({
  employeeId,
  defaultEmail,
  roles,
  defaultRoleId,
  lockEmail = false,
}: {
  employeeId?: string;
  defaultEmail?: string;
  /** Active roles; ones the inviter cannot grant are shown disabled. */
  roles: RoleOption[];
  defaultRoleId?: string;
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
        <FormField id={`invite-role-${employeeId ?? "new"}`} label="Role" error={fieldError(state, "role_id")}>
          <NativeSelect name="role_id" defaultValue={defaultRoleId ?? roles.find((r) => r.grantable)?.id}>
            {roles.map((r) => (
              <option key={r.id} value={r.id} disabled={!r.grantable}>
                {r.name}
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
