import { TriangleAlert } from "lucide-react";
import type { Conflict } from "@/lib/actions";

const TITLES: Record<string, string> = {
  overlapping_shift: "Overlapping shift",
  multiple_participants: "Different participants at the same time",
  outside_availability: "Outside availability",
  no_availability: "No availability recorded",
  unavailable: "Unavailable",
  leave_pending: "Leave pending",
  screening_not_cleared: "Worker screening",
  worker_inactive: "Worker inactive",
};

export function ConflictList({ conflicts, names }: { conflicts: Conflict[]; names?: Record<string, string> }) {
  return (
    <ul className="grid gap-1.5 text-sm">
      {conflicts.map((c, i) => (
        <li key={i} className="flex gap-2">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-[oklch(0.6_0.14_60)]" aria-hidden />
          <span>
            <strong className="font-medium">
              {c.employee_id && names?.[c.employee_id] ? `${names[c.employee_id]}: ` : ""}
              {TITLES[c.code] ?? c.code}
            </strong>{" "}
            <span className="text-muted-foreground">— {c.message}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
