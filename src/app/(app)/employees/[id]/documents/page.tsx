import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { todayIn } from "@/lib/documents";
import { PageHeader } from "@/components/page-header";
import { loadEmployeeDocuments } from "../../../documents/data";
import { DocumentsWorkspace } from "../../../documents/workspace";

export const metadata: Metadata = { title: "Documents & credentials" };

export default async function EmployeeDocumentsPage({ params }: PageProps<"/employees/[id]/documents">) {
  const { id } = await params;
  const session = await requireOrgSession();
  if (!can(session.active, "documents.view")) redirect(`/employees/${id}`);
  const { organisationId, timezone } = session.active;
  const supabase = await createClient();
  const { data: e } = await supabase
    .from("employees")
    .select("id, first_name, last_name, user_id")
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (!e) notFound();
  const data = await loadEmployeeDocuments(organisationId, id);
  const name = `${e.first_name} ${e.last_name}`;

  return (
    <>
      <PageHeader
        title="Documents & credentials"
        description={name}
        crumbs={[{ label: "Employees", href: "/employees" }, { label: name, href: `/employees/${id}` }, { label: "Documents" }]}
      />
      <DocumentsWorkspace
        organisationId={organisationId}
        employeeId={id}
        employeeUserId={e.user_id}
        timezone={timezone}
        today={todayIn(timezone)}
        {...data}
        access={{
          self: e.user_id === session.userId,
          upload: can(session.active, "documents.upload"),
          review: can(session.active, "documents.review"),
          restricted: can(session.active, "documents.view_restricted"),
          audit: can(session.active, "audit.view"),
          userId: session.userId,
        }}
      />
    </>
  );
}
