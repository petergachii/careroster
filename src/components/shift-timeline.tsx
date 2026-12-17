import { formatDateTime } from "@/lib/format";

export type ShiftEvent = {
  id: number;
  event: string;
  actor_user_id: string | null;
  employee_id: string | null;
  details: Record<string, unknown> | null;
  occurred_at: string;
};

const TEXT: Record<string, string> = {
  created: "Shift created",
  published: "Published",
  edited: "Details edited",
  rescheduled: "Time changed",
  cancelled: "Cancelled",
  offered: "Offered to {w}",
  assigned: "{w} assigned",
  accepted: "{w} accepted",
  declined: "{w} declined",
  allocation_removed: "{w} removed",
  withdrawn: "{w} can't attend",
  clocked_in: "{w} clocked in",
  clocked_out: "{w} clocked out",
  started: "Shift started",
  completed: "Shift completed",
  attendance_corrected: "Attendance corrected for {w}",
  exception_recorded: "Exception recorded for {w}",
  note_submitted: "Progress note submitted",
  note_returned: "Progress note returned",
  note_approved: "Progress note approved",
  handover_created: "Handover written",
  timesheet_approved: "Timesheet approved",
};

/** Read-only, append-only history of a shift (shift_events). */
export function ShiftTimeline({
  events,
  timezone,
  people,
  workers,
}: {
  events: ShiftEvent[];
  timezone: string;
  people: Record<string, string>;
  workers: Record<string, string>;
}) {
  if (!events.length) return <p className="text-sm text-muted-foreground">No history recorded yet.</p>;
  return (
    <ol className="relative grid gap-4 border-l pl-5 text-sm">
      {events.map((e) => {
        const who = e.employee_id ? (workers[e.employee_id] ?? "A worker") : "";
        const text = (TEXT[e.event] ?? e.event).replace("{w}", who);
        const reason = (e.details?.reason ?? e.details?.override_reason) as string | undefined;
        const by = e.actor_user_id ? people[e.actor_user_id] : null;
        return (
          <li key={e.id} className="relative">
            <span className="absolute top-1.5 -left-[1.6rem] size-2.5 rounded-full border-2 border-background bg-primary" aria-hidden />
            <div className="font-medium">{text}</div>
            <div className="text-muted-foreground">
              {formatDateTime(e.occurred_at, timezone)}
              {by && ` · by ${by}`}
              {!by && !e.actor_user_id && " · system"}
            </div>
            {reason && <div className="text-muted-foreground">“{reason}”</div>}
          </li>
        );
      })}
    </ol>
  );
}
