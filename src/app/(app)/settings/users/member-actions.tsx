"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ROLE_LABELS, ROLES, type Role } from "@/lib/auth/permissions";
import { revokeInvitation, updateMember } from "../actions";

export function MemberActions({
  membershipId,
  name,
  role,
  status,
}: {
  membershipId: string;
  name: string;
  role: string;
  status: string;
}) {
  const [pending, start] = useTransition();
  const run = (changes: { role?: Role; status?: "active" | "suspended" }, success: string) =>
    start(async () => {
      const r = await updateMember({ membershipId, ...changes });
      if (r.error) toast.error(r.error);
      else toast.success(success);
    });

  return (
    <div className="flex items-center justify-end gap-2">
      <NativeSelect
        aria-label={`Role for ${name}`}
        className="h-8 w-auto"
        value={role}
        disabled={pending}
        onChange={(e) => run({ role: e.target.value as Role }, "Role updated")}
      >
        {ROLES.map((r) => (
          <option key={r} value={r}>
            {ROLE_LABELS[r]}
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
          onConfirm={() => run({ status: "suspended" }, "Access suspended")}
        />
      ) : (
        <Button variant="outline" size="sm" disabled={pending} onClick={() => run({ status: "active" }, "Access restored")}>
          Restore
        </Button>
      )}
    </div>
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
