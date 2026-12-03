import { z } from "zod";
import { AU_STATES } from "@/lib/validation/organisation";

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a time");
const opt = (max: number) => z.string().trim().max(max).optional().default("");

export const shiftSchema = z
  .object({
    title: z.string().trim().min(2, "Enter a title").max(200),
    support_type_id: z.uuid("Choose a support type"),
    service_location_id: z.union([z.uuid(), z.literal("")]).optional().default(""),
    contact_user_id: z.union([z.uuid(), z.literal("")]).optional().default(""),
    status: z.enum(["draft", "open"]).default("open"),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Choose a date"),
    start_time: time,
    end_time: time,
    participant_ids: z.array(z.uuid()).max(20).default([]),
    required_workers: z.coerce.number().int().min(1).max(20).default(1),
    location_name: opt(200),
    address_line1: opt(200),
    suburb: opt(100),
    state: z
      .string()
      .optional()
      .default("")
      .refine((v) => !v || (AU_STATES as readonly string[]).includes(v), "Choose a state"),
    postcode: z
      .string()
      .trim()
      .optional()
      .default("")
      .refine((v) => !v || /^\d{4}$/.test(v), "Enter a 4-digit postcode"),
    description: opt(4000),
    internal_notes: opt(4000),
    repeat: z.enum(["none", "daily", "weekly", "fortnightly"]).default("none"),
    by_weekday: z.array(z.coerce.number().int().min(0).max(6)).default([]),
    repeat_end: z.enum(["until", "count"]).default("until"),
    until: z.string().optional().default(""),
    count: z.string().optional().default(""),
    override_reason: z.string().trim().max(500).optional().default(""),
    duplicated_from: z.string().optional().default(""),
  })
  .refine((s) => s.start_time !== s.end_time, { message: "Start and finish can't be the same", path: ["end_time"] })
  .refine((s) => s.repeat === "none" || s.repeat === "daily" || s.by_weekday.length > 0, {
    message: "Choose at least one day",
    path: ["by_weekday"],
  })
  .refine((s) => s.repeat === "none" || (s.repeat_end === "until" ? /^\d{4}-\d{2}-\d{2}$/.test(s.until) && s.until >= s.date : /^\d+$/.test(s.count) && +s.count >= 1 && +s.count <= 366), {
    message: "Set when the series ends (up to 366 shifts / 1 year)",
    path: ["until"],
  });

export type ShiftInput = z.input<typeof shiftSchema>;
export type Shift = z.output<typeof shiftSchema>;

/** Convert form values to the save_shift payload. */
export function toSavePayload(s: Shift, id: string | null) {
  return {
    id,
    title: s.title,
    support_type_id: s.support_type_id,
    service_location_id: s.service_location_id || null,
    contact_user_id: s.contact_user_id || null,
    status: s.status,
    date: s.date,
    start_time: s.start_time,
    end_time: s.end_time,
    participant_ids: s.participant_ids,
    required_workers: s.required_workers,
    location_name: s.location_name,
    address_line1: s.address_line1,
    suburb: s.suburb,
    state: s.state,
    postcode: s.postcode,
    description: s.description,
    internal_notes: s.internal_notes,
    duplicated_from: s.duplicated_from || null,
    override_reason: s.override_reason,
    recurrence:
      id || s.repeat === "none"
        ? null
        : {
            frequency: s.repeat,
            by_weekday: s.repeat === "daily" ? [] : s.by_weekday,
            until: s.repeat_end === "until" ? s.until : null,
            count: s.repeat_end === "count" ? Number(s.count) : null,
          },
  };
}

/** Shift length in hours (handles overnight). */
export function shiftHours(start: string, end: string) {
  const [sh, sm] = start.split(":").map(Number);
  const [eh, em] = end.split(":").map(Number);
  let mins = eh * 60 + em - (sh * 60 + sm);
  if (mins <= 0) mins += 24 * 60;
  return mins / 60;
}
