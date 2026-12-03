import { z } from "zod";

/** Standard result for server actions used by forms. */
export type ActionResult = {
  ok?: boolean;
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
  // Messages raised deliberately by our functions (P0001/P0002/22023/23505/42501) are written for users.
  if (["P0001", "P0002", "22023", "23505", "42501"].includes(error.code ?? "") && error.message && !/violates|constraint|relation/i.test(error.message)) {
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
