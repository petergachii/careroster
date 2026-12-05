import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import type { MigrationEntity } from "@/lib/migration/fields";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { UploadForm } from "./upload-form";

export const metadata: Metadata = { title: "New import" };

export default async function NewImportPage() {
  const session = await requireOrgSession();
  if (!can(session.active, "data.import")) redirect("/settings");
  // Importing also needs the manage permission for what is imported (the database checks this too).
  const entities: MigrationEntity[] = [];
  if (can(session.active, "employees.manage")) entities.push("employees");
  if (can(session.active, "participants.manage")) entities.push("participants");
  return (
    <>
      <PageHeader
        title="New import"
        description="Nothing is created yet: after uploading you'll match the columns, see every problem the check finds, and approve the import."
        crumbs={[{ label: "Settings", href: "/settings" }, { label: "Migration Centre", href: "/settings/migration" }, { label: "New import" }]}
      />
      <Card>
        <CardContent className="pt-6">
          {entities.length ? (
            <UploadForm entities={entities} />
          ) : (
            <p className="text-sm">Importing also needs permission to manage employees or participants. Ask an administrator.</p>
          )}
        </CardContent>
      </Card>
    </>
  );
}
