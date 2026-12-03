import { z } from "zod";
import { CERTIFICATION_KINDS, LOCATION_KINDS, SHIFT_CATEGORIES } from "@/lib/domain";
import { optionalText } from "@/lib/actions";
import { AU_STATES } from "@/lib/validation/organisation";

const checkbox = z.preprocess((v) => v === "on" || v === "true" || v === true, z.boolean());

export const supportTypeSchema = z.object({
  name: z.string().trim().min(2, "Enter a name").max(100),
  category: z.enum(SHIFT_CATEGORIES, "Choose the closest category"),
  description: optionalText(2000),
  default_required_workers: z.coerce.number().int().min(1, "At least 1").max(20, "At most 20"),
  worker_instructions: optionalText(4000),
  requires_checklist: checkbox,
  billable: checkbox,
  travel_billable: checkbox,
  active: checkbox,
  requirements: z.array(z.enum(CERTIFICATION_KINDS)).default([]),
});
export type SupportTypeInput = z.infer<typeof supportTypeSchema>;

export const locationSchema = z.object({
  name: z.string().trim().min(2, "Enter a name").max(120),
  kind: z.enum(LOCATION_KINDS, "Choose a type"),
  address_line1: optionalText(200),
  suburb: optionalText(100),
  state: z
    .string()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || (AU_STATES as readonly string[]).includes(v), "Choose a state"),
  postcode: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^\d{4}$/.test(v), "Enter a 4-digit postcode"),
  phone: optionalText(20),
  active: checkbox,
});
export type LocationInput = z.infer<typeof locationSchema>;

/** FormData → plain object, collecting repeated keys (checkbox groups) into arrays. */
export function formObject(fd: FormData, arrays: string[] = []) {
  const out: Record<string, unknown> = {};
  for (const [k, v] of fd.entries()) {
    if (k.startsWith("$")) continue;
    if (arrays.includes(k)) out[k] = [...((out[k] as unknown[]) ?? []), v];
    else out[k] = v;
  }
  for (const k of arrays) out[k] ??= [];
  return out;
}
