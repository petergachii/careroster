/**
 * What the Migration Centre can import. This mirrors
 * private.migration_fields() in the database, which is what actually checks
 * and cleans the values; here are the labels, help and the column names
 * other systems commonly use (for mapping suggestions).
 */

export const MIGRATION_ENTITIES = ["employees", "participants"] as const;
export type MigrationEntity = (typeof MIGRATION_ENTITIES)[number];

/** Every kind of import, including document archives (which have no column mapping). */
export type BatchEntity = MigrationEntity | "employee_documents";

export const ENTITY_LABELS: Record<BatchEntity, { plural: string; singular: string }> = {
  employees: { plural: "Employees", singular: "employee" },
  participants: { plural: "Participants", singular: "participant" },
  employee_documents: { plural: "Employee documents", singular: "document" },
};

export type FieldDef = {
  field: string;
  label: string;
  required?: boolean;
  help?: string;
  synonyms: string[];
};

const shared = {
  email: { field: "email", label: "Email", synonyms: ["email", "email address", "e-mail", "work email", "personal email", "mail", "contact email"] },
  phone: {
    field: "phone",
    label: "Phone",
    help: "A missing leading zero is restored and flagged.",
    synonyms: ["phone", "mobile", "mobile number", "mobile phone", "phone number", "contact number", "cell", "telephone", "mob", "ph", "mobile no"],
  },
  address_line1: { field: "address_line1", label: "Address line 1", synonyms: ["address", "address line 1", "street", "street address", "address1", "residential address", "home address"] },
  address_line2: { field: "address_line2", label: "Address line 2", synonyms: ["address line 2", "address2", "unit", "apartment"] },
  suburb: { field: "suburb", label: "Suburb", synonyms: ["suburb", "city", "town", "locality"] },
  state: { field: "state", label: "State", help: "VIC or Victoria both work.", synonyms: ["state", "state territory", "state/territory", "territory"] },
  postcode: { field: "postcode", label: "Postcode", synonyms: ["postcode", "post code", "postal code", "zip", "zip code"] },
} satisfies Record<string, FieldDef>;

export const FIELDS: Record<MigrationEntity, FieldDef[]> = {
  employees: [
    {
      field: "source_reference",
      label: "Employee ID (from your old system)",
      help: "Kept on the employee and used to spot duplicates and repeat imports.",
      synonyms: ["employee id", "employee number", "employee no", "staff id", "staff number", "staff no", "emp no", "emp id", "payroll id", "payroll number", "id", "external id", "record id", "reference"],
    },
    { field: "first_name", label: "First name", required: true, synonyms: ["first name", "given name", "given names", "forename", "firstname", "fname", "christian name"] },
    { field: "last_name", label: "Last name", required: true, synonyms: ["last name", "surname", "family name", "lastname", "lname"] },
    shared.email,
    shared.phone,
    shared.address_line1,
    shared.address_line2,
    shared.suburb,
    shared.state,
    shared.postcode,
    {
      field: "employment_type",
      label: "Employment type",
      help: "Full time, Part time, Casual or Contractor. Blank means Casual.",
      synonyms: ["employment type", "employment status", "employment basis", "contract type", "employee type", "work type"],
    },
    { field: "position", label: "Position", synonyms: ["position", "job title", "title", "role", "job role", "position title"] },
    { field: "commencement_date", label: "Start date", synonyms: ["start date", "commencement date", "date started", "hire date", "employment start date", "date of hire", "commenced", "start"] },
    {
      field: "ndis_screening_status",
      label: "NDIS worker screening status",
      help: "Not started, Pending, Cleared, Expired, Barred or Not applicable.",
      synonyms: ["ndis screening status", "worker screening status", "screening status", "wsc status"],
    },
    {
      field: "ndis_screening_number",
      label: "NDIS worker screening number",
      synonyms: ["ndis worker screening", "ndis screening", "ndis screening number", "worker screening number", "worker screening check", "wsc number", "screening number", "ndiswsc"],
    },
    { field: "ndis_screening_expiry", label: "NDIS screening expiry", synonyms: ["ndis screening expiry", "screening expiry", "worker screening expiry", "wsc expiry"] },
    { field: "wwcc_status", label: "WWCC status", help: "Not started, Pending, Cleared, Expired, Barred or Not applicable.", synonyms: ["wwcc status", "wwc status", "working with children status"] },
    { field: "wwcc_number", label: "WWCC number", synonyms: ["wwcc", "wwcc number", "wwc number", "working with children", "working with children check", "blue card", "blue card number"] },
    { field: "wwcc_expiry", label: "WWCC expiry", synonyms: ["wwcc expiry", "wwc expiry", "working with children expiry", "blue card expiry"] },
    { field: "status", label: "Status", help: "Active, On leave or Inactive. Blank means Active.", synonyms: ["status", "employee status", "active status"] },
  ],
  participants: [
    {
      field: "source_reference",
      label: "Client ID (from your old system)",
      help: "Kept on the participant and used to spot duplicates and repeat imports.",
      synonyms: ["client id", "client number", "participant id", "customer id", "customer number", "id", "external id", "record id", "reference", "client no"],
    },
    { field: "first_name", label: "First name", required: true, synonyms: ["first name", "given name", "given names", "forename", "firstname", "fname"] },
    { field: "last_name", label: "Last name", required: true, synonyms: ["last name", "surname", "family name", "lastname", "lname"] },
    { field: "preferred_name", label: "Preferred name", synonyms: ["preferred name", "known as", "nickname", "preferred"] },
    { field: "date_of_birth", label: "Date of birth", required: true, help: "DD/MM/YYYY or YYYY-MM-DD.", synonyms: ["date of birth", "dob", "birth date", "birthdate", "d o b", "birthday"] },
    { field: "ndis_number", label: "NDIS number", help: "9 digits; spaces are removed.", synonyms: ["ndis number", "ndis no", "ndis", "ndis participant number", "participant number", "ndis id"] },
    shared.email,
    shared.phone,
    shared.address_line1,
    shared.address_line2,
    shared.suburb,
    shared.state,
    shared.postcode,
    { field: "service_commencement_date", label: "Service start date", synonyms: ["service start date", "service commencement date", "service start", "commencement date", "start date", "date commenced"] },
    { field: "status", label: "Status", help: "Active, Inactive or Discharged. Blank means Active.", synonyms: ["status", "client status", "participant status"] },
  ],
};

export function fieldLabel(entity: MigrationEntity, field: string): string {
  return FIELDS[entity].find((f) => f.field === field)?.label ?? field;
}
