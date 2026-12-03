import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import { cn } from "@/lib/utils";

export type ParticipantAlert = { id: string; severity: "info" | "warning" | "critical"; title: string; body: string | null };

const STYLE = {
  critical: { icon: CircleAlert, className: "border-destructive/40 bg-destructive/10 text-destructive", label: "Critical" },
  warning: { icon: TriangleAlert, className: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300", label: "Warning" },
  info: { icon: Info, className: "border-primary/30 bg-primary/5 text-foreground", label: "Information" },
} as const;

const ORDER = { critical: 0, warning: 1, info: 2 } as const;

/** Pinned participant alerts, most severe first. Read-only. */
export function ParticipantAlerts({ alerts, className }: { alerts: ParticipantAlert[]; className?: string }) {
  if (!alerts.length) return null;
  const sorted = [...alerts].sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
  return (
    <ul className={cn("grid gap-2", className)} aria-label="Participant alerts">
      {sorted.map((a) => {
        const s = STYLE[a.severity];
        return (
          <li key={a.id} className={cn("flex gap-3 rounded-lg border p-3 text-sm", s.className)}>
            <s.icon className="mt-0.5 size-4 shrink-0" aria-hidden />
            <div className="grid gap-0.5">
              <span className="font-semibold">
                <span className="sr-only">{s.label}: </span>
                {a.title}
              </span>
              {a.body && <span className="whitespace-pre-wrap text-foreground/80">{a.body}</span>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
