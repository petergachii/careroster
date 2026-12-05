import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { ArchiveForm } from "./archive-form";

export const metadata: Metadata = { title: "Import documents" };

export default async function ImportDocumentsPage() {
  const session = await requireOrgSession();
  if (!can(session.active, "data.import")) redirect("/settings");
  return (
    <>
      <PageHeader
        title="Import employee documents"
        description="Bring certificates, checks and other documents across from another system in one ZIP. Each file is matched to an employee and category for you to confirm; imported documents need verifying before they count as approved."
        crumbs={[{ label: "Settings", href: "/settings" }, { label: "Migration Centre", href: "/settings/migration" }, { label: "Import documents" }]}
      />
      <Card>
        <CardContent className="pt-6">
          {can(session.active, "documents.upload") ? (
            <ArchiveForm />
          ) : (
            <p className="text-sm">Importing documents also needs permission to upload documents for employees. Ask an administrator.</p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
