"use client";

import { useActionState, useState } from "react";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import type { RoleOption } from "./member-actions";
import { inviteUser } from "../actions";
import { CopyLink } from "./copy-link";
import { LocationPicker, type LocationOption } from "./location-access";

export function InviteForm({
  employeeId,
  defaultEmail,
  roles,
  defaultRoleId,
  lockEmail = false,
  locations,
  allowAllLocations = true,
}: {
  employeeId?: string;
  defaultEmail?: string;
  /** Active roles; ones the inviter cannot grant are shown disabled. */
  roles: RoleOption[];
  defaultRoleId?: string;
  lockEmail?: boolean;
  /** When given, the form offers a location limit. */
  locations?: LocationOption[];
  /** False for location-limited inviters, who can only invite to their own locations. */
  allowAllLocations?: boolean;
}) {
  const [state, action, pending] = useActionState(inviteUser, undefined);
  const [all, setAll] = useState(allowAllLocations);
  const [selected, setSelected] = useState<string[]>(allowAllLocations ? [] : (locations ?? []).map((l) => l.id));
  return (
    <div className="grid gap-4">
      <form action={action} className="grid items-start gap-4 sm:grid-cols-[2fr_1fr_auto]" noValidate>
        {employeeId && <input type="hidden" name="employee_id" value={employeeId} />}
        {locations && (
          <>
            <input type="hidden" name="scope_all" value={all ? "true" : "false"} />
            {!all && selected.map((id) => <input key={id} type="hidden" name="location_ids" value={id} />)}
          </>
        )}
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
        {locations && (
          <div className="sm:col-span-3">
            <div className="grid gap-2">
              <p className="text-sm font-medium">Location access</p>
              <LocationPicker
                name={`invite-${employeeId ?? "new"}`}
                locations={locations}
                all={all}
                selected={selected}
                allowAll={allowAllLocations}
                onChange={(a, s) => {
                  setAll(a);
                  setSelected(s);
                }}
              />
              {fieldError(state, "location_ids") && (
                <p role="alert" className="text-sm text-destructive">
                  {fieldError(state, "location_ids")}
                </p>
              )}
            </div>
          </div>
        )}
      </form>
      <FormFeedback state={state} />
      {state?.data?.link && <CopyLink link={state.data.link} />}
    </div>
  );
}
