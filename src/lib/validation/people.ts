import { z } from "zod";
import { optionalDate, optionalText } from "@/lib/actions";
import {
  CERTIFICATION_KINDS,
  CHECK_STATUSES,
  COMMUNICATION_METHODS,
  EMPLOYEE_STATUSES,
  EMPLOYMENT_TYPES,
  PARTICIPANT_STATUSES,
} from "@/lib/domain";
import { AU_STATES } from "@/lib/validation/organisation";

const name = (what: string) => z.string().trim().min(1, `Enter the ${what}`).max(100);
const optionalEmail = z
  .string()
  .trim()
  .toLowerCase()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || z.email().safeParse(v).success, "Enter a valid email address");
const optionalPhone = z
  .string()
  .optional()
  .transform((v) => (v ? v.replace(/[\s()-]/g, "") : null))
  .refine((v) => v === null || /^\+?\d{8,12}$/.test(v), "Enter a valid phone number");
const optionalState = z
  .string()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || (AU_STATES as readonly string[]).includes(v), "Choose a state");
const optionalPostcode = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : null))
  .refine((v) => v === null || /^\d{4}$/.test(v), "Enter a 4-digit postcode");
const notFuture = (d: string | null) => d === null || d <= new Date().toISOString().slice(0, 10);

const address = {
  address_line1: optionalText(200),
  address_line2: optionalText(200),
  suburb: optionalText(100),
  state: optionalState,
  postcode: optionalPostcode,
};

// ----------------------------------------------------------------- participants

export const participantSchema = z.object({
  first_name: name("first name"),
  last_name: name("last name"),
  preferred_name: optionalText(100),
  date_of_birth: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Enter a date of birth")
    .refine((d) => d > "1900-01-01" && notFuture(d), "Enter a valid date of birth"),
  ndis_number: z
    .string()
    .optional()
    .transform((v) => (v ? v.replace(/\s/g, "") : null))
    .refine((v) => v === null || /^\d{9}$/.test(v), "NDIS numbers are 9 digits"),
  email: optionalEmail,
  phone: optionalPhone,
  ...address,
  preferred_communication: z.enum(COMMUNICATION_METHODS).optional().or(z.literal("")).transform((v) => v || null),
  service_commencement_date: optionalDate,
  status: z.enum(PARTICIPANT_STATUSES),
});
export type ParticipantInput = z.input<typeof participantSchema>;

export const supportInfoSchema = z.object({
  important_support_info: optionalText(5000),
  support_requirements: optionalText(5000),
  risk_information: optionalText(5000),
  worker_instructions: optionalText(4000),
  communication_preferences: optionalText(2000),
  support_preferences: optionalText(2000),
});

export const alertSchema = z.object({
  severity: z.enum(["info", "warning", "critical"], "Choose a level"),
  title: z.string().trim().min(2, "Enter a short title").max(120),
  body: optionalText(2000),
});

export const goalSchema = z.object({
  goal: z.string().trim().min(2, "Describe the goal").max(500),
  details: optionalText(2000),
});

export const contactSchema = z.object({
  full_name: z.string().trim().min(2, "Enter their name").max(120),
  relationship: optionalText(60),
  phone: optionalPhone,
  email: optionalEmail,
  is_primary: z.preprocess((v) => v === "on" || v === true, z.boolean()),
}).refine((c) => c.phone || c.email, { message: "Enter a phone number or email", path: ["phone"] });

// ----------------------------------------------------------------- employees

export const employeeSchema = z
  .object({
    first_name: name("first name"),
    last_name: name("last name"),
    email: optionalEmail,
    phone: optionalPhone,
    ...address,
    employment_type: z.enum(EMPLOYMENT_TYPES),
    position: optionalText(100),
    commencement_date: optionalDate,
    ndis_screening_status: z.enum(CHECK_STATUSES),
    ndis_screening_number: optionalText(40),
    ndis_screening_expiry: optionalDate,
    wwcc_status: z.enum(CHECK_STATUSES),
    wwcc_number: optionalText(40),
    wwcc_expiry: optionalDate,
    skills: z
      .string()
      .optional()
      .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 30) : [])),
    experience_summary: optionalText(2000),
    preferred_locations: z
      .string()
      .optional()
      .transform((v) => (v ? v.split(",").map((s) => s.trim()).filter(Boolean).slice(0, 20) : [])),
    preferred_weekly_hours: z
      .string()
      .optional()
      .transform((v) => (v ? Number(v) : null))
      .refine((v) => v === null || (Number.isFinite(v) && v >= 0 && v <= 168), "Enter hours between 0 and 168"),
    status: z.enum(EMPLOYEE_STATUSES),
  })
  .refine((e) => e.ndis_screening_status !== "cleared" || e.ndis_screening_expiry, {
    message: "Enter the expiry date for a cleared check",
    path: ["ndis_screening_expiry"],
  });
export type EmployeeInput = z.input<typeof employeeSchema>;

export const qualificationSchema = z.object({
  name: z.string().trim().min(2, "Enter the qualification").max(200),
  institution: optionalText(200),
  completed_on: optionalDate.refine(notFuture, "Completion date can't be in the future"),
});

export const certificationSchema = z
  .object({
    kind: z.enum(CERTIFICATION_KINDS),
    name: z.string().trim().min(2, "Enter a name").max(200),
    issuer: optionalText(200),
    reference_number: optionalText(80),
    issued_on: optionalDate,
    expires_on: optionalDate,
  })
  .refine((c) => !c.issued_on || !c.expires_on || c.expires_on >= c.issued_on, {
    message: "Expiry must be after the issue date",
    path: ["expires_on"],
  });

/** What a worker may change on their own employee record. */
export const myContactSchema = z.object({
  phone: optionalText(20),
  address_line1: optionalText(200),
  suburb: optionalText(100),
  state: z
    .string()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || ["ACT", "NSW", "NT", "QLD", "SA", "TAS", "VIC", "WA"].includes(v), "Choose a state"),
  postcode: z
    .string()
    .trim()
    .optional()
    .transform((v) => (v ? v : null))
    .refine((v) => v === null || /^\d{4}$/.test(v), "Enter a 4-digit postcode"),
});
