"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Loader2, UserX } from "lucide-react";
import { Button } from "@/components/ui/button";
import * as AlertDialog from "@radix-ui/react-alert-dialog";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  loadRemovalPreview,
  removeEmployee,
  type RemovalPreview,
} from "../remove-actions";

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

export function RemoveEmployee({
  employeeId,
  name,
}: {
  employeeId: string;
  name: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [preview, setPreview] = useState<RemovalPreview>();
  const [loadError, setLoadError] = useState<string>();
  const [reason, setReason] = useState("");
  const [typed, setTyped] = useState("");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();

  function onOpenChange(next: boolean) {
    setOpen(next);
    if (next) {
      setPreview(undefined);
      setLoadError(undefined);
      setError(undefined);
      setReason("");
      setTyped("");
      void loadRemovalPreview(employeeId).then((r) =>
        r.preview ? setPreview(r.preview) : setLoadError(r.error),
      );
    }
  }

  const nameMatches =
    typed.trim().replace(/\s+/g, " ").toLowerCase() ===
    name.replace(/\s+/g, " ").toLowerCase();

  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Trigger asChild>
        <Button
          variant="outline"
          className="text-destructive hover:text-destructive"
        >
          <UserX /> Remove
        </Button>
      </AlertDialog.Trigger>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-50 bg-black/40" />
        <AlertDialog.Content className="fixed top-1/2 left-1/2 z-50 grid max-h-[90svh] w-[calc(100%-2rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 gap-4 overflow-y-auto rounded-xl border bg-card p-6 shadow-lg">
          <AlertDialog.Title className="text-lg font-semibold">
            Remove {name}?
          </AlertDialog.Title>
          <AlertDialog.Description className="text-sm text-muted-foreground">
            This can&apos;t be undone. If they might come back, deactivate them
            instead.
          </AlertDialog.Description>

          {!preview && !loadError && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Checking
              their records…
            </p>
          )}
          {loadError && (
            <p role="alert" className="text-sm text-destructive">
              {loadError}
            </p>
          )}

          {preview && preview.is_self && (
            <p className="text-sm">
              You can&apos;t remove yourself. Ask another administrator.
            </p>
          )}

          {preview && !preview.is_self && (
            <form
              className="grid gap-4 text-sm"
              onSubmit={(e) => {
                e.preventDefault();
                setError(undefined);
                start(async () => {
                  const r = await removeEmployee({
                    employeeId,
                    reason,
                    confirmName: typed,
                  });
                  if (r.error) return setError(r.error);
                  toast.success(r.message ?? "Employee removed.");
                  setOpen(false);
                  router.push("/employees");
                  router.refresh();
                });
              }}
            >
              <div className="grid gap-1">
                <p className="font-medium">Straight away</p>
                <ul className="grid list-disc gap-1 pl-5 text-muted-foreground">
                  <li>
                    {preview.has_account
                      ? "Their access to this organisation is revoked and they're signed out."
                      : "Any open invitation is cancelled."}
                  </li>
                  {preview.future_shifts > 0 && (
                    <li>
                      {plural(preview.future_shifts, "upcoming shift")} will be
                      unassigned and need cover.
                    </li>
                  )}
                  {preview.houses > 0 && (
                    <li>
                      They&apos;re taken off{" "}
                      {plural(preview.houses, "house team")}.
                    </li>
                  )}
                  <li>
                    {preview.documents > 0
                      ? `${plural(preview.documents, "staff document")}, their`
                      : "Their"}{" "}
                    qualifications, certifications, availability and upcoming
                    leave are deleted.
                  </li>
                </ul>
              </div>

              {preview.has_history ? (
                <div className="grid gap-1 rounded-md border bg-muted/40 p-3">
                  <p className="font-medium">Their work history is kept</p>
                  <p className="text-muted-foreground">
                    {[
                      preview.past_shifts &&
                        plural(preview.past_shifts, "past shift"),
                      preview.attendance &&
                        plural(preview.attendance, "attendance record"),
                      preview.notes && plural(preview.notes, "progress note"),
                      preview.checklists &&
                        plural(preview.checklists, "checklist"),
                    ]
                      .filter(Boolean)
                      .join(", ")}{" "}
                    stay with participants and rosters, because NDIS rosters,
                    case notes and payment records have to be kept. Their name,
                    address, role and screening details stay on a read-only
                    record (hidden from lists); contact details are cleared.
                    After {preview.retention_years} years the record is
                    anonymised automatically.
                  </p>
                </div>
              ) : (
                <p className="rounded-md border bg-muted/40 p-3">
                  <span className="font-medium">No work history,</span> so their
                  employee record is deleted completely.
                </p>
              )}

              <FormField
                id="remove-reason"
                label="Reason"
                hint="At least 10 characters. Recorded in the audit log."
              >
                <Textarea
                  value={reason}
                  maxLength={500}
                  onChange={(e) => setReason(e.target.value)}
                />
              </FormField>
              <FormField id="remove-confirm" label={`Type ${name} to confirm`}>
                <Input
                  value={typed}
                  autoComplete="off"
                  onChange={(e) => setTyped(e.target.value)}
                />
              </FormField>

              {error && (
                <p role="alert" className="text-destructive">
                  {error}
                </p>
              )}
              <div className="flex flex-wrap justify-end gap-2">
                <AlertDialog.Cancel asChild>
                  <Button type="button" variant="outline" disabled={pending}>
                    Cancel
                  </Button>
                </AlertDialog.Cancel>
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={
                    pending || !nameMatches || reason.trim().length < 10
                  }
                >
                  {pending && (
                    <Loader2 className="size-4 animate-spin" aria-hidden />
                  )}
                  {preview.has_history ? "Remove employee" : "Delete employee"}
                </Button>
              </div>
            </form>
          )}
          {(loadError || preview?.is_self) && (
            <div className="flex justify-end">
              <AlertDialog.Cancel asChild>
                <Button variant="outline">Close</Button>
              </AlertDialog.Cancel>
            </div>
          )}
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}
