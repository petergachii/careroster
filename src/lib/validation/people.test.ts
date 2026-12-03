import { describe, expect, it } from "vitest";
import { expiryState } from "@/lib/format";
import { certificationSchema, contactSchema, employeeSchema, participantSchema } from "./people";

const participant = {
  first_name: "Pat",
  last_name: "Citizen",
  date_of_birth: "1990-05-01",
  ndis_number: "430 000 001",
  email: "",
  phone: "0412 345 678",
  state: "",
  postcode: "",
  preferred_communication: "",
  service_commencement_date: "",
  status: "active",
};

describe("participant validation", () => {
  it("normalises optional fields to null and strips spaces from NDIS numbers", () => {
    const p = participantSchema.parse(participant);
    expect(p.ndis_number).toBe("430000001");
    expect(p.email).toBeNull();
    expect(p.state).toBeNull();
    expect(p.preferred_communication).toBeNull();
    expect(p.phone).toBe("0412345678");
  });
  it("rejects bad NDIS numbers and future dates of birth", () => {
    expect(participantSchema.safeParse({ ...participant, ndis_number: "12345" }).success).toBe(false);
    expect(participantSchema.safeParse({ ...participant, date_of_birth: "2999-01-01" }).success).toBe(false);
  });
});

describe("contact validation", () => {
  it("needs a phone number or an email", () => {
    expect(contactSchema.safeParse({ full_name: "Jo", phone: "", email: "" }).success).toBe(false);
    expect(contactSchema.safeParse({ full_name: "Jo Smith", phone: "0400 000 000", email: "" }).success).toBe(true);
  });
});

describe("employee validation", () => {
  const base = {
    first_name: "Wes",
    last_name: "Worker",
    employment_type: "casual",
    ndis_screening_status: "cleared",
    ndis_screening_expiry: "2030-01-01",
    wwcc_status: "not_applicable",
    status: "active",
    skills: "Manual handling, Auslan ,",
    preferred_weekly_hours: "24",
  };
  it("splits comma lists and converts hours", () => {
    const e = employeeSchema.parse(base);
    expect(e.skills).toEqual(["Manual handling", "Auslan"]);
    expect(e.preferred_weekly_hours).toBe(24);
  });
  it("requires an expiry date for a cleared worker screening check", () => {
    expect(employeeSchema.safeParse({ ...base, ndis_screening_expiry: "" }).success).toBe(false);
  });
});

describe("certifications", () => {
  it("rejects expiry before issue", () => {
    expect(certificationSchema.safeParse({ kind: "cpr", name: "CPR", issued_on: "2026-01-01", expires_on: "2025-01-01" }).success).toBe(false);
  });
  it("classifies expiry dates", () => {
    const today = new Date("2026-12-03T00:00:00");
    expect(expiryState("2026-12-01", today)).toBe("expired");
    expect(expiryState("2026-12-20", today)).toBe("soon");
    expect(expiryState("2027-06-01", today)).toBe("ok");
    expect(expiryState(null, today)).toBe("none");
  });
});
