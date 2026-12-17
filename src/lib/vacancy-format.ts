import { formatShiftTime } from "@/lib/tz";

/** "just now", "12 min ago", "3 h ago", "2 days ago". */
export function ago(iso: string | null, now: Date): string | null {
  if (!iso) return null;
  const mins = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return `${Math.round(hours / 24)} days ago`;
}

const TIER = ["", "primary", "secondary", "backup", "management"];

/** One line per alert event, for the vacancy's history. */
export function describeVacancyEvent(e: { kind: string; tier: number | null; recipients: number | null }): string {
  const people = e.recipients === 1 ? "1 person" : `${e.recipients ?? 0} people`;
  switch (e.kind) {
    case "opened":
      return "Reported";
    case "notified":
      return e.tier === 0 ? `Alerted everyone who can allocate here (${people})` : `Alerted ${TIER[e.tier ?? 0] || "rostering"} contacts (${people})`;
    case "escalated":
      return `No response: escalated to ${TIER[e.tier ?? 0] || "the next"} contacts (${people})`;
    case "repeated":
      return `Still unacknowledged: reminded ${TIER[e.tier ?? 0] || "management"} contacts (${people})`;
    case "priority_raised":
      return "Shift is now close: marked urgent";
    case "acknowledged":
      return "Acknowledged";
    case "reminder":
      return "Reminder: still not filled close to the start";
    case "resolved":
      return "Resolved";
    case "closed":
      return "Closed";
    default:
      return e.kind;
  }
}

export function vacancyWhen(startsAt: string, endsAt: string, tz: string) {
  const t = formatShiftTime(startsAt, endsAt, tz);
  return `${t.day}, ${t.range}`;
}
