import { z } from "zod";

export const AU_STATES = ["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"] as const;

export const AU_TIMEZONES = [
  "Australia/Sydney",
  "Australia/Melbourne",
  "Australia/Brisbane",
  "Australia/Adelaide",
  "Australia/Darwin",
  "Australia/Perth",
  "Australia/Hobart",
  "Australia/Broken_Hill",
  "Australia/Lord_Howe",
  "Australia/Eucla",
] as const;

/**
 * ABN checksum (Australian Business Register algorithm): subtract 1 from the
 * first digit, multiply each digit by its weight, sum, and the total must be
 * divisible by 89.
 */
export function isValidAbn(input: string): boolean {
  const digits = input.replace(/\s/g, "");
  if (!/^\d{11}$/.test(digits)) return false;
  const weights = [10, 1, 3, 5, 7, 9, 11, 13, 15, 17, 19];
  const sum = digits
    .split("")
    .map(Number)
    .reduce((acc, d, i) => acc + (i === 0 ? d - 1 : d) * weights[i], 0);
  return sum % 89 === 0;
}

const trimmed = (max: number) => z.string().trim().max(max);

export const organisationSchema = z.object({
  legal_name: trimmed(200).min(2, "Enter the registered business name"),
  trading_name: trimmed(200).optional().or(z.literal("")),
  abn: z
    .string()
    .transform((v) => v.replace(/\s/g, ""))
    .refine(isValidAbn, "Enter a valid 11-digit ABN"),
  business_email: z.email("Enter a valid email address").trim().max(254),
  phone: z
    .string()
    .transform((v) => v.replace(/[\s()-]/g, ""))
    .refine((v) => /^(\+?61|0)\d{8,9}$/.test(v), "Enter an Australian phone number"),
  address_line1: trimmed(200).min(3, "Enter a street address"),
  address_line2: trimmed(200).optional().or(z.literal("")),
  suburb: trimmed(100).min(2, "Enter a suburb"),
  state: z.enum(AU_STATES, "Choose a state or territory"),
  postcode: z.string().trim().regex(/^\d{4}$/, "Enter a 4-digit postcode"),
  timezone: z.enum(AU_TIMEZONES, "Choose a time zone"),
});

export type OrganisationInput = z.input<typeof organisationSchema>;
export type Organisation = z.output<typeof organisationSchema>;
