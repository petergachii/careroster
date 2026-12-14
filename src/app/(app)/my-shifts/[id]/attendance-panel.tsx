"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { AlertTriangle, Clock, LogIn, LogOut, MapPin } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { clockInAction, clockOutAction, reportShiftProblem, requestClockOutNoteException } from "../attendance-actions";

export type MyAttendance = {
  clock_in_at: string | null;
  clock_out_at: string | null;
  worked_minutes: number | null;
  shift_completed: boolean | null;
  incomplete_tasks: string | null;
} | null;

type Props = {
  shiftId: string;
  assignmentId: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  attendance: MyAttendance;
  locationEnabled: boolean;
};

const fmt = (iso: string, tz: string) =>
  new Intl.DateTimeFormat("en-AU", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }).format(new Date(iso));
const hm = (min: number) => `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, "0")} min`;

const PROBLEMS = [
  ["participant_cancellation", "Participant cancelled"],
  ["interrupted_shift", "Shift was interrupted"],
  ["emergency_termination", "Emergency — shift ended"],
  ["worker_cancellation", "I can't do this shift"],
] as const;

/** One-shot location for this clock action only. Never watched or polled. */
function getLocationOnce(): Promise<{ lat: number; lng: number; accuracy_m: number } | null> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve(null);
  return new Promise((resolve) =>
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy_m: Math.round(p.coords.accuracy) }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
    ),
  );
}

export function AttendancePanel({ shiftId, assignmentId, startsAt, endsAt, timezone, attendance, locationEnabled }: Props) {
  const [now, setNow] = useState<number | null>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [needLate, setNeedLate] = useState(false);
  const [needEarly, setNeedEarly] = useState(false);
  const [needNote, setNeedNote] = useState(false);
  const [noteReason, setNoteReason] = useState("");
  const [noteRequested, setNoteRequested] = useState(false);
  const [lateReason, setLateReason] = useState("");
  const [earlyReason, setEarlyReason] = useState("");
  const [completed, setCompleted] = useState<boolean | null>(null);
  const [tasks, setTasks] = useState("");
  const [shareLocation, setShareLocation] = useState(false);
  const [problemOpen, setProblemOpen] = useState(false);
  const [problemKind, setProblemKind] = useState<string>(PROBLEMS[0][0]);
  const [problemText, setProblemText] = useState("");
  // One id per attempt: a retry after a network failure re-sends the same id, so it can't record twice.
  const inId = useRef<string | null>(null);
  const outId = useRef<string | null>(null);

  useEffect(() => {
    const tick = () => setNow(Date.now());
    tick();
    const t = setInterval(tick, 30_000);
    return () => clearInterval(t);
  }, []);

  const start_ = new Date(startsAt).getTime();
  const end = new Date(endsAt).getTime();
  const clockedIn = Boolean(attendance?.clock_in_at);
  const clockedOut = Boolean(attendance?.clock_out_at);
  const opensAt = start_ - 60 * 60_000;
  const lateNow = now !== null && now > start_ + 10 * 60_000;
  const earlyNow = now !== null && now < end - 10 * 60_000;

  const doClockIn = () =>
    start(async () => {
      setError(null);
      inId.current ??= crypto.randomUUID();
      const location = locationEnabled && shareLocation ? await getLocationOnce() : null;
      if (locationEnabled && shareLocation && !location) toast.info("Location unavailable — clocking in without it.");
      const r = await clockInAction({ assignmentId, shiftId, requestId: inId.current, location, lateReason });
      if (r.data?.need === "late_reason") {
        setNeedLate(true);
        setError(r.error ?? null);
        inId.current = null;
        return;
      }
      if (r.error) {
        setError(r.error); // keep the same id so a retry can't record twice
        return;
      }
      inId.current = null;
      toast.success(r.message);
    });

  const doClockOut = () =>
    start(async () => {
      setError(null);
      if (completed === null) {
        setError("Say whether you completed the shift.");
        return;
      }
      if (!completed && tasks.trim().length < 3) {
        setError("Describe what wasn't completed.");
        return;
      }
      outId.current ??= crypto.randomUUID();
      const location = locationEnabled && shareLocation ? await getLocationOnce() : null;
      const r = await clockOutAction({ assignmentId, shiftId, requestId: outId.current, completed, incompleteTasks: tasks, earlyReason, location });
      if (r.data?.need === "progress_note") {
        setNeedNote(true);
        setError(r.error ?? null);
        outId.current = null;
        return;
      }
      if (r.data?.need === "early_reason") {
        setNeedEarly(true);
        setError(r.error ?? null);
        outId.current = null;
        return;
      }
      if (r.error) {
        setError(r.error);
        return;
      }
      outId.current = null;
      toast.success(r.message);
    });

  const askNoteException = () =>
    start(async () => {
      const r = await requestClockOutNoteException({ assignmentId, shiftId, reason: noteReason });
      if (r.error) {
        toast.error(r.error);
        return;
      }
      toast.success(r.message);
      setNoteRequested(true);
    });

  const sendProblem = () =>
    start(async () => {
      const r = await reportShiftProblem({ shiftId, assignmentId, kind: problemKind, reason: problemText });
      if (r.error) {
        toast.error(r.error);
        return;
      }
      toast.success(r.message);
      setProblemOpen(false);
      setProblemText("");
    });

  if (now === null) return <div className="h-24 animate-pulse rounded-xl border bg-muted/30" aria-hidden />;

  const consent = locationEnabled && !clockedOut && (
    <label className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-0.5 size-4" checked={shareLocation} onChange={(e) => setShareLocation(e.target.checked)} />
      <span>
        <MapPin className="mr-1 inline size-3.5" aria-hidden />
        Share my location for this {clockedIn ? "clock-out" : "clock-in"} only. It is recorded once, never tracked.
      </span>
    </label>
  );

  return (
    <section aria-labelledby="attendance-title" className="grid gap-4 rounded-xl border bg-card p-4">
      <h2 id="attendance-title" className="flex items-center gap-2 font-semibold">
        <Clock className="size-4 text-primary" aria-hidden /> Attendance
      </h2>

      {error && (
        <Alert variant="destructive">
          <AlertTriangle aria-hidden />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {clockedOut ? (
        <dl className="grid grid-cols-[7rem_1fr] gap-y-1 text-sm">
          <dt className="text-muted-foreground">Clocked in</dt>
          <dd>{fmt(attendance!.clock_in_at!, timezone)}</dd>
          <dt className="text-muted-foreground">Clocked out</dt>
          <dd>{fmt(attendance!.clock_out_at!, timezone)}</dd>
          <dt className="text-muted-foreground">Worked</dt>
          <dd className="font-medium">{hm(attendance!.worked_minutes ?? 0)}</dd>
          {attendance!.shift_completed === false && (
            <>
              <dt className="text-muted-foreground">Not completed</dt>
              <dd className="whitespace-pre-wrap">{attendance!.incomplete_tasks}</dd>
            </>
          )}
        </dl>
      ) : clockedIn ? (
        <div className="grid gap-4">
          <p className="text-sm">
            Clocked in at <strong>{fmt(attendance!.clock_in_at!, timezone)}</strong> ·{" "}
            {hm(Math.max(0, Math.floor((now - new Date(attendance!.clock_in_at!).getTime()) / 60_000)))} so far
          </p>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Did you complete everything planned for this shift?</legend>
            <div className="flex gap-2">
              <Button type="button" variant={completed === true ? "default" : "outline"} onClick={() => setCompleted(true)} aria-pressed={completed === true}>
                Yes
              </Button>
              <Button type="button" variant={completed === false ? "default" : "outline"} onClick={() => setCompleted(false)} aria-pressed={completed === false}>
                No
              </Button>
            </div>
          </fieldset>
          {completed === false && (
            <FormField id="incomplete-tasks" label="What wasn't completed, and why?" required>
              <Textarea rows={2} value={tasks} onChange={(e) => setTasks(e.target.value)} />
            </FormField>
          )}
          {(needEarly || earlyNow) && (
            <FormField id="early-reason" label="Reason for finishing early" required={needEarly} hint={needEarly ? undefined : "Needed if you finish more than 10 minutes early."}>
              <Textarea rows={2} value={earlyReason} onChange={(e) => setEarlyReason(e.target.value)} />
            </FormField>
          )}
          {needNote && (
            <div className="grid gap-2 rounded-lg border p-3">
              <p className="text-sm">
                Write and submit the progress note below, then clock out. If you can&apos;t write it now, ask your coordinator to approve
                clocking out without it.
              </p>
              {noteRequested ? (
                <p className="text-sm text-muted-foreground">Request sent. Try clocking out again once your coordinator has approved it.</p>
              ) : (
                <>
                  <FormField id="note-exception-reason" label="Why can't you write the note now?">
                    <Textarea rows={2} value={noteReason} onChange={(e) => setNoteReason(e.target.value)} />
                  </FormField>
                  <Button variant="outline" className="justify-self-start" onClick={askNoteException} disabled={pending || noteReason.trim().length < 3}>
                    Ask coordinator to approve
                  </Button>
                </>
              )}
            </div>
          )}
          {consent}
          <Button size="lg" onClick={doClockOut} disabled={pending} className="w-full sm:w-auto">
            <LogOut /> {pending ? "Clocking out…" : "Clock out"}
          </Button>
        </div>
      ) : now < opensAt ? (
        <p className="text-sm text-muted-foreground">Clock-in opens at {fmt(new Date(opensAt).toISOString(), timezone)} (60 minutes before the start).</p>
      ) : now > end ? (
        <p className="text-sm text-muted-foreground">This shift has ended without a clock-in. Your coordinator will record your attendance — contact them if you worked it.</p>
      ) : (
        <div className="grid gap-4">
          <p className="text-sm">
            Starts at <strong>{fmt(startsAt, timezone)}</strong>
            {lateNow && <span className="text-destructive"> · you&apos;re {Math.floor((now - start_) / 60_000)} minutes late</span>}
          </p>
          {(needLate || lateNow) && (
            <FormField id="late-reason" label="Reason for arriving late" required>
              <Textarea rows={2} value={lateReason} onChange={(e) => setLateReason(e.target.value)} />
            </FormField>
          )}
          {consent}
          <Button size="lg" onClick={doClockIn} disabled={pending} className="w-full sm:w-auto">
            <LogIn /> {pending ? "Clocking in…" : "Clock in"}
          </Button>
        </div>
      )}

      {!clockedOut && now < end + 6 * 3600_000 && (
        <div className="border-t pt-3">
          {problemOpen ? (
            <div className="grid gap-3">
              <FormField id="problem-kind" label="What happened?">
                <NativeSelect value={problemKind} onChange={(e) => setProblemKind(e.target.value)}>
                  {PROBLEMS.map(([v, l]) => (
                    <option key={v} value={v}>
                      {l}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField id="problem-text" label="Details" hint="Your coordinator is notified straight away. In an emergency call 000 first.">
                <Textarea rows={3} value={problemText} onChange={(e) => setProblemText(e.target.value)} />
              </FormField>
              <div className="flex gap-2">
                <Button onClick={sendProblem} disabled={pending || problemText.trim().length < 3}>
                  Send report
                </Button>
                <Button variant="ghost" onClick={() => setProblemOpen(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="ghost" size="sm" onClick={() => setProblemOpen(true)}>
              <AlertTriangle /> Report a problem with this shift
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
