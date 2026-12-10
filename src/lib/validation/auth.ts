import { z } from "zod";

export const passwordSchema = z
  .string()
  .min(10, "Use at least 10 characters")
  .max(72, "Use 72 characters or fewer")
  .refine((v) => /[a-z]/i.test(v) && /\d/.test(v), "Include at least one letter and one number");

export const signInSchema = z.object({
  email: z.email("Enter a valid email address").trim().toLowerCase(),
  password: z.string().min(1, "Enter your password"),
});

export const signUpSchema = z.object({
  full_name: z.string().trim().min(2, "Enter your full name").max(120),
  email: z.email("Enter a valid email address").trim().toLowerCase(),
  password: passwordSchema,
});

export const forgotPasswordSchema = z.object({
  email: z.email("Enter a valid email address").trim().toLowerCase(),
});

export const resetPasswordSchema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((v) => v.password === v.confirm, { message: "Passwords do not match", path: ["confirm"] });

// Control characters (browsers silently remove tab, CR and LF from URLs, so
// "/<tab>/evil.example" becomes "//evil.example") and backslashes (treated
// as "/"). Checked on the raw value and once percent-decoded.
const UNSAFE_URL_CHARS = /[\u0000-\u001F\u007F\\]/;
const SAFE_BASE = "https://careroster.invalid";

/**
 * A path on this site to go to after signing in, or `fallback`. Only the
 * path, query and fragment of a same-origin URL are ever returned, so the
 * result can't send anyone to another site, whatever the input.
 */
export function safeNextPath(next: unknown, fallback = "/dashboard"): string {
  if (typeof next !== "string" || next.length === 0 || next.length > 2048) return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || UNSAFE_URL_CHARS.test(next)) return fallback;
  let decoded: string;
  try {
    decoded = decodeURIComponent(next);
  } catch {
    return fallback;
  }
  if (decoded.startsWith("//") || UNSAFE_URL_CHARS.test(decoded)) return fallback;
  let url: URL;
  try {
    url = new URL(next, SAFE_BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== SAFE_BASE) return fallback;
  return url.pathname + url.search + url.hash;
}
