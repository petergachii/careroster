"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Check, KeyRound, Send, Star, UserMinus } from "lucide-react";
import { toast } from "sonner";
import { ConflictList } from "@/components/conflict-list";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { Textarea } from "@/components/ui/textarea";
import type { Conflict } from "@/lib/actions";
import { allocateWorker, removeAllocation } from "../../actions";

export type Allocation = {
  id: string;
  status: string;
  employeeId: string;
  name: string;
  when: string | null;
  declineReason: string | null;
  overrideReason: string | null;
};

export type Candidate = {
  employee_id: string;
  full_name: string;
  job_position: string | null;
  preferred: boolean;
  has_login: boolean;
  allocation_status: string | null;
  conflicts: Conflict[];
};

const LIVE = ["offered", "assigned", "accepted"];

export function AllocationPanel({
  shiftId,
  isDraft,
  editable,
  canOverride,
  allocations,
  candidates,
}: {
  shiftId: string;
  isDraft: boolean;
  editable: boolean;
  canOverride: boolean;
  allocations: Allocation[];
  candidates: Candidate[];
}) {
  const [pending, start] = useTransition();
  const [showAll, setShowAll] = useState(false);
  const live = allocations.filter((a) => LIVE.includes(a.status));
  const history = allocations.filter((a) => !LIVE.includes(a.status));
  const available = candidates.filter((c) => !c.allocation_status || !LIVE.includes(c.allocation_status));
  const clear = available.filter((c) => c.conflicts.length === 0);
  const withConflicts = available.filter((c) => c.conflicts.length > 0);
  const list = showAll ? [...clear, ...withConflicts] : clear.slice(0, 8);

  const allocate = (c: Candidate, mode: "offer" | "assign", reason?: string) =>
    start(async () => {
      const r = await allocateWorker(shiftId, c.employee_id, mode, reason);
      if (r.error) toast.error(r.error);
      else toast.success(mode === "offer" ? `Offer sent to ${c.full_name}` : `${c.full_name} assigned`);
    });

  return (
    <div className="grid gap-6">
      <section className="grid gap-2" aria-label="Allocated workers">
        {isDraft && <p className="text-sm text-muted-foreground">This shift is a draft. Publish it to allocate workers.</p>}
        {!isDraft && live.length === 0 && <p className="text-sm text-muted-foreground">No workers allocated yet.</p>}
        {live.map((a) => (
          <div key={a.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
            <div className="grid gap-0.5 text-sm">
              <span className="flex items-center gap-2 font-medium">
                {a.name} <StatusBadge value={a.status} />
              </span>
              {a.when && <span className="text-muted-foreground">{a.status === "offered" ? "Offered" : "Updated"} {a.when}</span>}
              {a.overrideReason && <span className="text-muted-foreground">Override: {a.overrideReason}</span>}
            </div>
            {editable && (
              <ConfirmDialog
                trigger={
                  <Button variant="ghost" size="sm" disabled={pending}>
                    <UserMinus /> Remove
                  </Button>
                }
                title={`Remove ${a.name}?`}
                description="They'll be notified that they're no longer on this shift. The allocation is kept in the shift's history."
                confirmLabel="Remove"
                destructive
                onConfirm={async () => {
                  const r = await removeAllocation(shiftId, a.id);
                  if (r.error) toast.error(r.error);
                }}
              />
            )}
          </div>
        ))}
      </section>

      {editable && (
        <section className="grid gap-3" aria-label="Available workers">
          <h3 className="text-sm font-semibold">Allocate a worker</h3>
          {candidates.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No employees yet. <Link href="/employees/new" className="text-primary underline underline-offset-2">Add one</Link>.
            </p>
          ) : list.length === 0 && !showAll ? (
            <p className="text-sm text-muted-foreground">Nobody is free of conflicts for this shift.</p>
          ) : null}
          <ul className="grid gap-2">
            {list.map((c) => (
              <CandidateRow key={c.employee_id} c={c} pending={pending} canOverride={canOverride} onAllocate={allocate} />
            ))}
          </ul>
          {(withConflicts.length > 0 || clear.length > 8) && (
            <Button variant="link" className="justify-self-start px-0" onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Show only available workers" : `Show all workers (${withConflicts.length} with conflicts)`}
            </Button>
          )}
        </section>
      )}

      {history.length > 0 && (
        <section className="grid gap-2 text-sm" aria-label="Allocation history">
          <h3 className="font-semibold">History</h3>
          {history.map((a) => (
            <div key={a.id} className="flex flex-wrap items-center gap-2 text-muted-foreground">
              <span className="text-foreground">{a.name}</span> <StatusBadge value={a.status} />
              {a.when && <span>{a.when}</span>}
              {a.declineReason && <span>— {a.declineReason}</span>}
            </div>
          ))}
        </section>
      )}
    </div>
  );
}

function CandidateRow({
  c,
  pending,
  canOverride,
  onAllocate,
}: {
  c: Candidate;
  pending: boolean;
  canOverride: boolean;
  onAllocate: (c: Candidate, mode: "offer" | "assign", reason?: string) => void;
}) {
  const [reason, setReason] = useState("");
  const hasConflicts = c.conflicts.length > 0;

  return (
    <li className="grid gap-2 rounded-lg border p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-sm">
          <span className="flex items-center gap-1.5 font-medium">
            {c.full_name}
            {c.preferred && <Star className="size-3.5 fill-warning text-warning" aria-label="Preferred by participant" />}
            {!c.has_login && <KeyRound className="size-3.5 text-muted-foreground" aria-label="Not yet invited to sign in" />}
          </span>
          {c.job_position && <span className="text-muted-foreground">{c.job_position}</span>}
        </div>
        {!hasConflicts && (
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={pending || !c.has_login} title={c.has_login ? undefined : "Invite them to sign in before sending offers"} onClick={() => onAllocate(c, "offer")}>
              <Send /> Offer
            </Button>
            <Button size="sm" disabled={pending} onClick={() => onAllocate(c, "assign")}>
              <Check /> Assign
            </Button>
          </div>
        )}
      </div>
      {hasConflicts && (
        <div className="grid gap-2 rounded-md bg-warning/10 p-3">
          <ConflictList conflicts={c.conflicts} />
          {canOverride ? (
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="outline" className="justify-self-start" disabled={pending}>
                  Override and assign…
                </Button>
              }
              title={`Assign ${c.full_name} despite conflicts?`}
              description="Record why this allocation is appropriate. The reason is saved on the allocation and in the audit log."
              confirmLabel="Override and assign"
              onConfirm={() => {
                if (reason.trim().length < 5) {
                  toast.error("Enter a reason of at least 5 characters.");
                  return;
                }
                onAllocate(c, "assign", reason);
              }}
            >
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} aria-label="Override reason" placeholder="e.g. Participant requested continuity of support" />
            </ConfirmDialog>
          ) : (
            <p className="text-xs text-muted-foreground">Only an administrator can allocate a worker with conflicts.</p>
          )}
        </div>
      )}
    </li>
  );
}
