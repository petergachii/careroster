"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { AlertTriangle, Check, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/textarea";
import { StatusBadge } from "@/components/status-badge";
import { acknowledgeVacancy, closeVacancy } from "@/app/(app)/roster/vacancy-actions";

export type VacancyCardData = {
  vacancyId: string;
  shiftId: string;
  title: string;
  when: string;
  location: string | null;
  worker: string | null;
  cause: string;
  reason: string | null;
  priority: "critical" | "high";
  status: "open" | "acknowledged";
  acknowledgedBy: string | null;
  acknowledgedAgo: string | null;
  openedAgo: string;
  timeline: string[];
};

/**
 * One shift that needs cover. "I'm handling this" stops the escalation for
 * everyone; the database decides who may do either action.
 */
export function VacancyCard({ v, canClose, showShiftLink = true }: { v: VacancyCardData; canClose: boolean; showShiftLink?: boolean }) {
  const [pending, start] = useTransition();
  const [reason, setReason] = useState("");
  const urgent = v.priority === "critical";
  const what = v.worker ? `${v.worker} ${v.cause === "worker_withdrew" ? "can't attend" : "was removed"}` : "A worker is no longer rostered";

  return (
    <div
      className={
        "grid gap-3 rounded-xl border p-4 " +
        (urgent && v.status === "open" ? "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950/40" : "bg-card")
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-2 font-medium">
            {urgent && <AlertTriangle className="size-4 text-red-600 dark:text-red-400" aria-hidden />}
            {showShiftLink ? (
              <Link href={`/roster/shifts/${v.shiftId}`} className="hover:underline">
                {v.title}
              </Link>
            ) : (
              <span>Cover needed</span>
            )}
            <StatusBadge value={v.priority} />
            <StatusBadge value={v.status} />
          </div>
          <div className="text-sm text-muted-foreground">
            {v.when}
            {v.location && <> · {v.location}</>}
          </div>
        </div>
        <span className="text-xs text-muted-foreground">Reported {v.openedAgo}</span>
      </div>

      <p className="text-sm">
        {what}
        {v.reason && <span className="text-muted-foreground"> · {v.reason}</span>}
      </p>
      {v.status === "acknowledged" && v.acknowledgedBy && (
        <p className="text-sm text-muted-foreground">
          {v.acknowledgedBy} is handling this{v.acknowledgedAgo && <> (since {v.acknowledgedAgo})</>}.
        </p>
      )}

      {v.timeline.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Alert history</summary>
          <ol className="mt-2 grid gap-1 border-l pl-4">
            {v.timeline.map((t, i) => (
              <li key={i}>{t}</li>
            ))}
          </ol>
        </details>
      )}

      <div className="flex flex-wrap gap-2">
        {v.status === "open" && (
          <Button
            size="sm"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await acknowledgeVacancy(v.vacancyId);
                if (r.error) toast.error(r.error);
                else toast.success("Marked as yours. Alerts have stopped.");
              })
            }
          >
            <Check /> I&apos;m handling this
          </Button>
        )}
        {showShiftLink && (
          <Button asChild size="sm" variant="outline">
            <Link href={`/roster/shifts/${v.shiftId}`}>Find cover</Link>
          </Button>
        )}
        {canClose && (
          <ConfirmDialog
            trigger={
              <Button size="sm" variant="ghost" disabled={pending}>
                <X /> Close without filling
              </Button>
            }
            title="Close this cover request?"
            description="Use this when the shift is covered some other way or no longer needs a worker. Everyone who was alerted is told."
            confirmLabel="Close request"
            onConfirm={async () => {
              const r = await closeVacancy(v.vacancyId, reason);
              if (r.error) toast.error(r.error);
              else toast.success("Cover request closed");
            }}
          >
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={2} maxLength={500} aria-label="Reason (required)" placeholder="Reason (required)" />
          </ConfirmDialog>
        )}
      </div>
    </div>
  );
}
