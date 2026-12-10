import { z } from "zod";

/** Standard result for server actions used by forms. */
export type Conflict = { code: string; message: string; shift_id?: string; employee_id?: string };

export type ActionResult = {
  ok?: boolean;
  /** Scheduling conflicts returned by the database (SCHEDULING_CONFLICT). */
  conflicts?: Conflict[];
  error?: string;
  message?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  data?: Record<string, string>;
};

export const fieldErrors = (e: z.ZodError) =>
  z.flattenError(e).fieldErrors as Record<string, string[] | undefined>;

/** Map a Postgres/PostgREST error to a message that is safe to show. */
export function dbErrorMessage(error: { code?: string; message?: string } | null, fallback: string) {
  if (!error) return fallback;
  if (error.code === "STEP_UP_REQUIRED") return "Confirm it's you with your passkey (use Confirm at the top of the page), then try again.";
  if (error.code === "PASSKEY_REQUIRED") return "Verify with your passkey to continue.";
  // Messages raised deliberately by our functions (P0001/P0002/22023/23505/42501) are written for users.
  if (["P0001", "P0002", "22023", "23505", "42501", "54000"].includes(error.code ?? "") && error.message && !/violates|constraint|relation/i.test(error.message)) {
    return error.message;
  }
  if (error.code === "23505") return "A record with these details already exists.";
  if (error.code === "42501") return "You do not have permission to do that.";
  console.error("Database error", error.code, error.message);
  return fallback;
}

/** Empty strings from forms become null so optional DB columns stay NULL. */
export const optionalText = (max = 500) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : null));

export const optionalDate = z
  .string()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Enter a valid date");

/** Extract conflicts from a SCHEDULING_CONFLICT error raised by the database. */
export function conflictsFrom(error: { message?: string; details?: string | null } | null): Conflict[] | null {
  if (!error || error.message !== "SCHEDULING_CONFLICT") return null;
  try {
    return JSON.parse(error.details ?? "[]") as Conflict[];
  } catch {
    return [];
  }
}
