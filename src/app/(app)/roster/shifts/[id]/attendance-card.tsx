"use client";

import { useState, useTransition } from "react";
import { AlertTriangle, History, Pencil, Plus } from "lucide-react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { label, MANAGER_EXCEPTION_KINDS } from "@/lib/domain";
import { approveClockOutNoteException, correctAttendance, recordException, resolveException } from "../../attendance-actions";

export type AttendanceRow = {
  assignmentId: string;
  worker: string;
  clockIn: string | null; // display
  clockOut: string | null;
  clockInLocal: string; // yyyy-MM-ddTHH:mm in the org's zone (form default)
  clockOutLocal: string;
  workedMinutes: number | null;
  inMethod: string | null;
  outMethod: string | null;
  hasLocation: boolean;
  completed: boolean | null;
  incompleteTasks: string | null;
  corrections: { id: number; field: string; from: string; to: string; reason: string; by: string; at: string }[];
};
export type ExceptionRow = { id: string; kind: string; worker: string | null; reason: string; status: string; at: string; by: string; resolution: string | null };

const hm = (m: number) => `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")}`;

function Correction({ row, shiftId, onDone }: { row: AttendanceRow; shiftId: string; onDone: () => void }) {
  const [pending, start] = useTransition();
  const [clockIn, setIn] = useState(row.clockInLocal);
  const [clockOut, setOut] = useState(row.clockOutLocal);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string>();
  const key = row.assignmentId;
  return (
    <div className="grid gap-3 rounded-lg border bg-muted/20 p-3">
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField id={`ci-${key}`} label="Start" required>
          <Input type="datetime-local" value={clockIn} onChange={(e) => setIn(e.target.value)} />
        </FormField>
        <FormField id={`co-${key}`} label="Finish" hint="Leave empty if they are still on shift.">
          <Input type="datetime-local" value={clockOut} onChange={(e) => setOut(e.target.value)} />
        </FormField>
      </div>
      <FormField id={`cr-${key}`} label="Reason" required hint="Kept with the original times; the worker is notified." error={error}>
        <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </FormField>
      <div className="flex gap-2">
        <Button
          size="sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await correctAttendance({ assignmentId: row.assignmentId, shiftId, clockIn, clockOut, reason });
              if (r.error) {
                setError(r.error);
                return;
              }
              toast.success(r.message);
              onDone();
            })
          }
        >
          Save correction
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function AttendanceCard({
  shiftId,
  rows,
  exceptions,
  canEdit,
  started,
}: {
  shiftId: string;
  rows: AttendanceRow[];
  exceptions: ExceptionRow[];
  canEdit: boolean;
  started: boolean;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [kind, setKind] = useState<string>(MANAGER_EXCEPTION_KINDS[0]);
  const [who, setWho] = useState<string>(rows[0]?.assignmentId ?? "");
  const [text, setText] = useState("");
  const [resolving, setResolving] = useState<string | null>(null);
  const [resolution, setResolution] = useState("");
  const [pending, start] = useTransition();

  return (
    <div className="grid gap-5">
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No confirmed workers yet.</p>
      ) : (
        <ul className="grid gap-4">
          {rows.map((r) => (
            <li key={r.assignmentId} className="grid gap-2 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium">{r.worker}</span>
                {canEdit && editing !== r.assignmentId && (
                  <Button size="sm" variant="ghost" onClick={() => setEditing(r.assignmentId)}>
                    <Pencil /> {r.clockIn ? "Correct" : "Record attendance"}
                  </Button>
                )}
              </div>
              <dl className="grid grid-cols-[6.5rem_1fr] gap-y-0.5">
                <dt className="text-muted-foreground">Clock in</dt>
                <dd>
                  {r.clockIn ?? <span className="text-muted-foreground">{started ? "Not clocked in" : "—"}</span>}
                  {r.inMethod === "manager_entry" && <span className="text-muted-foreground"> · entered by coordinator</span>}
                </dd>
                <dt className="text-muted-foreground">Clock out</dt>
                <dd>
                  {r.clockOut ?? (r.clockIn ? <StatusBadge tone="info">On shift</StatusBadge> : <span className="text-muted-foreground">—</span>)}
                  {r.outMethod === "manager_entry" && <span className="text-muted-foreground"> · entered by coordinator</span>}
                </dd>
                {r.workedMinutes !== null && (
                  <>
                    <dt className="text-muted-foreground">Worked</dt>
                    <dd className="font-medium">{hm(r.workedMinutes)}</dd>
                  </>
                )}
                {r.completed === false && (
                  <>
                    <dt className="text-muted-foreground">Not completed</dt>
                    <dd className="whitespace-pre-wrap">{r.incompleteTasks}</dd>
                  </>
                )}
                {r.hasLocation && (
                  <>
                    <dt className="text-muted-foreground">Location</dt>
                    <dd className="text-muted-foreground">Recorded with consent</dd>
                  </>
                )}
              </dl>
              {editing === r.assignmentId && <Correction row={r} shiftId={shiftId} onDone={() => setEditing(null)} />}
              {r.corrections.length > 0 && (
                <details className="text-muted-foreground">
                  <summary className="flex cursor-pointer items-center gap-1">
                    <History className="size-3.5" aria-hidden /> {r.corrections.length} correction{r.corrections.length > 1 ? "s" : ""}
                  </summary>
                  <ul className="mt-2 grid gap-2 border-l pl-3">
                    {r.corrections.map((c) => (
                      <li key={c.id}>
                        {c.field === "clock_in_at" ? "Clock in" : "Clock out"}: {c.from} → {c.to}
                        <span className="block">
                          “{c.reason}” — {c.by}, {c.at}
                        </span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="grid gap-3 border-t pt-4">
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <AlertTriangle className="size-4 text-amber-600" aria-hidden /> Exceptions
        </h3>
        {exceptions.length === 0 ? (
          <p className="text-sm text-muted-foreground">None recorded.</p>
        ) : (
          <ul className="grid gap-3 text-sm">
            {exceptions.map((x) => (
              <li key={x.id} className="grid gap-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{label(x.kind)}</span>
                  {x.worker && <span className="text-muted-foreground">· {x.worker}</span>}
                  {x.status === "open" ? <StatusBadge tone="warning">Open</StatusBadge> : <StatusBadge tone="neutral">Resolved</StatusBadge>}
                </div>
                <p className="text-muted-foreground">
                  {x.reason} — {x.by}, {x.at}
                </p>
                {x.resolution && <p className="text-muted-foreground">Resolution: {x.resolution}</p>}
                {canEdit && x.status === "open" &&
                  (resolving === x.id ? (
                    <div className="grid gap-2">
                      <Textarea rows={2} aria-label={x.kind === "missing_progress_note" ? "Approval note" : "How it was resolved"} value={resolution} onChange={(e) => setResolution(e.target.value)} />
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          disabled={pending || resolution.trim().length < 3}
                          onClick={() =>
                            start(async () => {
                              const r =
                                x.kind === "missing_progress_note"
                                  ? await approveClockOutNoteException({ exceptionId: x.id, shiftId, note: resolution })
                                  : await resolveException({ exceptionId: x.id, shiftId, resolution });
                              if (r.error) toast.error(r.error);
                              else {
                                setResolving(null);
                                setResolution("");
                              }
                            })
                          }
                        >
                          {x.kind === "missing_progress_note" ? "Approve clock-out without note" : "Mark resolved"}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setResolving(null)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setResolving(x.id)}>
                      {x.kind === "missing_progress_note" ? "Review request" : "Resolve"}
                    </Button>
                  ))}
              </li>
            ))}
          </ul>
        )}
        {canEdit &&
          (adding ? (
            <div className="grid gap-3 rounded-lg border p-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <FormField id="exc-kind" label="Exception">
                  <NativeSelect value={kind} onChange={(e) => setKind(e.target.value)}>
                    {MANAGER_EXCEPTION_KINDS.map((k) => (
                      <option key={k} value={k}>
                        {label(k)}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
                <FormField id="exc-who" label="Worker">
                  <NativeSelect value={who} onChange={(e) => setWho(e.target.value)}>
                    <option value="">Whole shift</option>
                    {rows.map((r) => (
                      <option key={r.assignmentId} value={r.assignmentId}>
                        {r.worker}
                      </option>
                    ))}
                  </NativeSelect>
                </FormField>
              </div>
              <FormField id="exc-reason" label="What happened">
                <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} />
              </FormField>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  disabled={pending || text.trim().length < 3}
                  onClick={() =>
                    start(async () => {
                      const r = await recordException({ shiftId, assignmentId: who || null, kind, reason: text });
                      if (r.error) toast.error(r.error);
                      else {
                        toast.success(r.message);
                        setAdding(false);
                        setText("");
                      }
                    })
                  }
                >
                  Record exception
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button size="sm" variant="outline" className="justify-self-start" onClick={() => setAdding(true)}>
              <Plus /> Record exception
            </Button>
          ))}
      </div>
    </div>
  );
}
