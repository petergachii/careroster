"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { addMemberAsEmployee, assignMemberRole, revokeInvitation, updateMember } from "../actions";
import { useRouter } from "next/navigation";

export type RoleOption = { id: string; name: string; grantable: boolean };

export function MemberActions({
  membershipId,
  name,
  roleId,
  status,
  roles,
  editable,
}: {
  membershipId: string;
  name: string;
  roleId: string;
  status: string;
  roles: RoleOption[];
  /** False when this member has more access than the viewer (the database would refuse). */
  editable: boolean;
}) {
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ error?: string }>, success: string) =>
    start(async () => {
      const r = await fn();
      if (r.error) toast.error(r.error);
      else toast.success(success);
    });

  if (!editable) return <span className="text-xs text-muted-foreground">More access than you</span>;

  return (
    <div className="flex items-center justify-end gap-2">
      <NativeSelect
        aria-label={`Role for ${name}`}
        className="h-8 w-auto max-w-48"
        value={roleId}
        disabled={pending}
        onChange={(e) => run(() => assignMemberRole(membershipId, e.target.value), "Role updated")}
      >
        {roles.map((r) => (
          <option key={r.id} value={r.id} disabled={!r.grantable && r.id !== roleId}>
            {r.name}
          </option>
        ))}
      </NativeSelect>
      {status === "active" ? (
        <ConfirmDialog
          trigger={
            <Button variant="outline" size="sm" disabled={pending}>
              Suspend
            </Button>
          }
          title={`Suspend ${name}?`}
          description="They will no longer be able to sign in to this organisation or see any of its information. You can restore access later."
          confirmLabel="Suspend access"
          destructive
          onConfirm={() => run(() => updateMember({ membershipId, status: "suspended" }), "Access suspended")}
        />
      ) : (
        <Button
          variant="outline"
          size="sm"
          disabled={pending}
          onClick={() => run(() => updateMember({ membershipId, status: "active" }), "Access restored")}
        >
          Restore
        </Button>
      )}
    </div>
  );
}

export function AddToEmployeesButton({ membershipId, name }: { membershipId: string; name: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await addMemberAsEmployee(membershipId);
          if (r.error) toast.error(r.error);
          else {
            toast.success(`${name} added to Employees`);
            if (r.data?.id) router.push(`/employees/${r.data.id}`);
          }
        })
      }
    >
      Add to Employees
    </Button>
  );
}

export function RevokeInvitationButton({ id, email }: { id: string; email: string }) {
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="sm">
          Revoke
        </Button>
      }
      title="Revoke invitation?"
      description={`The link sent to ${email} will stop working.`}
      confirmLabel="Revoke"
      destructive
      onConfirm={async () => {
        const r = await revokeInvitation(id);
        if (r.error) toast.error(r.error);
        else toast.success("Invitation revoked");
      }}
    />
  );
}
