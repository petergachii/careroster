"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FormField } from "@/components/ui/form-field";
import { NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { supportAssignRole } from "../../actions";

export function ChangeRole({ sessionId, membershipId, currentRoleId, roles, email }: { sessionId: string; membershipId: string; currentRoleId: string; roles: { id: string; name: string }[]; email: string }) {
  const router = useRouter();
  const [roleId, setRoleId] = useState(currentRoleId);
  const [reason, setReason] = useState("");
  return (
    <ConfirmDialog
      trigger={
        <Button size="sm" variant="outline">
          Change role
        </Button>
      }
      title={`Change ${email}'s role?`}
      description="The organisation's administrators are notified and the change is recorded with your reason."
      confirmLabel="Change role"
      onConfirm={async () => {
        const r = await supportAssignRole({ sessionId, membershipId, roleId, reason });
        if (r.ok) {
          toast.success(r.message ?? "Role changed");
          router.refresh();
        } else toast.error(r.error ?? "Couldn't change the role");
      }}
    >
      <div className="grid gap-3">
        <FormField id={`role-${membershipId}`} label="New role">
          <NativeSelect value={roleId} onChange={(e) => setRoleId(e.target.value)}>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </NativeSelect>
        </FormField>
        <FormField id={`reason-${membershipId}`} label="Reason" required hint="At least 10 characters.">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} />
        </FormField>
      </div>
    </ConfirmDialog>
  );
}
