import "server-only";
import { createClient } from "@/lib/supabase/server";
import type { DocumentCategory, EmployeeDocument } from "@/lib/documents";

export type DocumentEvent = { id: string; document_id: string; action: string; actor_user_id: string | null; reason: string | null; created_at: string };

/** Everything the documents page needs for one employee, read as the signed-in user (RLS applies). */
export async function loadEmployeeDocuments(organisationId: string, employeeId: string) {
  const supabase = await createClient();
  const [{ data: categories }, { data: docs }, { data: certs }, { data: quals }] = await Promise.all([
    supabase.from("document_categories").select("*").eq("organisation_id", organisationId).order("sort_order").order("name"),
    supabase.from("employee_documents").select("*").eq("employee_id", employeeId).order("uploaded_at", { ascending: false }),
    supabase.from("employee_certifications").select("id, name").eq("employee_id", employeeId).order("name"),
    supabase.from("employee_qualifications").select("id, name").eq("employee_id", employeeId).order("name"),
  ]);
  const documents = (docs ?? []) as EmployeeDocument[];
  const ids = documents.map((d) => d.id);
  const { data: events } = ids.length
    ? await supabase.from("employee_document_events").select("*").in("document_id", ids).order("created_at")
    : { data: [] };
  const people = [...new Set([...(events ?? []).map((e) => e.actor_user_id), ...documents.map((d) => d.uploaded_by)].filter(Boolean))] as string[];
  const { data: profiles } = people.length
    ? await supabase.from("user_profiles").select("id, full_name").in("id", people)
    : { data: [] };
  return {
    categories: (categories ?? []) as DocumentCategory[],
    documents,
    events: (events ?? []) as DocumentEvent[],
    names: Object.fromEntries((profiles ?? []).map((p) => [p.id, p.full_name as string | null])) as Record<string, string | null>,
    evidence: [
      ...(certs ?? []).map((c) => ({ id: c.id as string, name: c.name as string, kind: "certification" as const })),
      ...(quals ?? []).map((q) => ({ id: q.id as string, name: q.name as string, kind: "qualification" as const })),
    ],
  };
}
