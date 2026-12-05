"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { startSupportSession } from "../../actions";

export function SupportStart({ organisationId }: { organisationId: string }) {
  const router = useRouter();
  const [scope, setScope] = useState<"read" | "write">("read");
  const [minutes, setMinutes] = useState(60);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await startSupportSession({ organisationId, scope, reason, minutes });
          if (!r.ok) return setError(r.error);
          setError(undefined);
          toast.success(r.message ?? "Started");
          if (scope === "read" && r.sessionId) router.push(`/platform/support/${r.sessionId}`);
          else router.refresh();
        });
      }}
    >
      <fieldset className="grid gap-2">
        <legend className="mb-1 text-sm font-medium">Access</legend>
        <label className="flex items-start gap-2 text-sm">
          <input type="radio" name="scope" value="read" checked={scope === "read"} onChange={() => setScope("read")} className="mt-1" />
          <span>
            Read-only <span className="text-muted-foreground">(starts now)</span>
          </span>
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="radio" name="scope" value="write" checked={scope === "write"} onChange={() => setScope("write")} className="mt-1" />
          <span>
            Make changes <span className="text-muted-foreground">(another superadmin must approve)</span>
          </span>
        </label>
      </fieldset>
      <FormField id="support-minutes" label="For">
        <NativeSelect value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
          {[15, 30, 60, 120, 240].map((m) => (
            <option key={m} value={m}>
              {m < 60 ? `${m} minutes` : `${m / 60} hour${m > 60 ? "s" : ""}`}
            </option>
          ))}
        </NativeSelect>
      </FormField>
      <FormField id="support-reason" label="Reason" required hint="At least 15 characters. The organisation's administrators see this." error={error}>
        <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} maxLength={500} />
      </FormField>
      <Button type="submit" disabled={pending || reason.trim().length < 15} className="min-h-11 justify-self-start sm:min-h-9">
        {scope === "read" ? "Start read-only session" : "Request access to make changes"}
      </Button>
    </form>
  );
}
