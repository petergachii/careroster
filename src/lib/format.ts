import { differenceInCalendarDays, differenceInYears, format, parseISO } from "date-fns";

/** Calendar date (YYYY-MM-DD from Postgres `date`) as dd/MM/yyyy. */
export function formatDate(value: string | null | undefined) {
  if (!value) return "—";
  return format(parseISO(value), "dd/MM/yyyy");
}

/** Instant (timestamptz) shown in the organisation's time zone. */
export function formatDateTime(value: string | null | undefined, timeZone: string) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("en-AU", {
    timeZone,
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

export function ageFrom(dob: string | null | undefined, today = new Date()) {
  return dob ? differenceInYears(today, parseISO(dob)) : null;
}

/** Days until a date (negative = past). Null when no date. */
export function daysUntil(value: string | null | undefined, today = new Date()) {
  return value ? differenceInCalendarDays(parseISO(value), today) : null;
}

export type ExpiryState = "none" | "ok" | "soon" | "expired";
/** "soon" = within 30 days. */
export function expiryState(value: string | null | undefined, today = new Date()): ExpiryState {
  const d = daysUntil(value, today);
  if (d === null) return "none";
  if (d < 0) return "expired";
  if (d <= 30) return "soon";
  return "ok";
}

export const fullName = (p: { first_name: string; last_name: string; preferred_name?: string | null }) =>
  `${p.preferred_name || p.first_name} ${p.last_name}`;
