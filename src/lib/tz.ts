import { formatInTimeZone, fromZonedTime } from "date-fns-tz";

/**
 * Time-zone helpers. Shifts are stored as instants (timestamptz) and always
 * shown in the ORGANISATION's time zone, never the browser's.
 */

/** Instant → local wall-clock parts in the org's zone. */
export function toLocalParts(instant: string | Date, tz: string) {
  return {
    date: formatInTimeZone(instant, tz, "yyyy-MM-dd"),
    time: formatInTimeZone(instant, tz, "HH:mm"),
    /** Floating ISO without offset, e.g. 2026-12-08T10:00:00 (used by the calendar). */
    floating: formatInTimeZone(instant, tz, "yyyy-MM-dd'T'HH:mm:ss"),
  };
}

/** Local wall-clock (YYYY-MM-DDTHH:mm[:ss]) in the org's zone → instant. */
export function fromLocal(wallClock: string, tz: string) {
  return fromZonedTime(wallClock, tz);
}

export function formatShiftTime(startsAt: string, endsAt: string, tz: string) {
  const day = formatInTimeZone(startsAt, tz, "EEE d MMM yyyy");
  const s = formatInTimeZone(startsAt, tz, "h:mm aaa");
  const sameDay = formatInTimeZone(startsAt, tz, "yyyy-MM-dd") === formatInTimeZone(endsAt, tz, "yyyy-MM-dd");
  const e = formatInTimeZone(endsAt, tz, sameDay ? "h:mm aaa" : "EEE d MMM, h:mm aaa");
  return { day, range: `${s} – ${e}`, full: `${day}, ${s} – ${e}` };
}
