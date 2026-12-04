import type { Metadata } from "next";
import { requireOrgSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { todayIn } from "@/lib/documents";
import { PageHeader } from "@/components/page-header";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { loadEmployeeDocuments } from "../../documents/data";
import { DocumentsWorkspace } from "../../documents/workspace";

export const metadata: Metadata = { title: "My documents" };

export default async function MyDocumentsPage() {
  const session = await requireOrgSession();
  const { organisationId, organisationName, timezone } = session.active;
  const supabase = await createClient();
  const { data: emp } = await supabase
    .from("employees")
    .select("id, user_id")
    .eq("organisation_id", organisationId)
    .eq("user_id", session.userId)
    .maybeSingle();

  return (
    <>
      <PageHeader
        title="Documents & credentials"
        description="Upload your checks, certificates and licences. Your organisation reviews them."
        crumbs={[{ label: "Profile", href: "/profile" }, { label: "Documents" }]}
      />
      {emp ? (
        <DocumentsWorkspace
          organisationId={organisationId}
          employeeId={emp.id}
          employeeUserId={emp.user_id}
          timezone={timezone}
          today={todayIn(timezone)}
          {...await loadEmployeeDocuments(organisationId, emp.id)}
          access={{ self: true, upload: false, review: false, restricted: false, userId: session.userId }}
        />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>No employee record</CardTitle>
            <CardDescription>
              Your login isn&apos;t linked to an employee record in {organisationName}, so there is nowhere to keep documents yet.
            </CardDescription>
          </CardHeader>
        </Card>
      )}
    </>
  );
}
