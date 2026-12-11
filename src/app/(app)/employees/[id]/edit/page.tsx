import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { EmployeeForm } from "../../employee-form";
import { employeeDefaults } from "../../defaults";

export const metadata: Metadata = { title: "Edit employee" };

export default async function EditEmployeePage({ params }: PageProps<"/employees/[id]/edit">) {
  const { id } = await params;
  const session = await requireOrgSession();
  if (!can(session.active, "employees.manage")) redirect(`/employees/${id}`);
  const supabase = await createClient();
  const { data: e } = await supabase
    .from("employees")
    .select("*")
    .eq("id", id)
    .eq("organisation_id", session.active.organisationId)
    .maybeSingle();
  if (!e) notFound();
  if (e.removed_at) redirect(`/employees/${id}`);
  const name = `${e.first_name} ${e.last_name}`;
  return (
    <>
      <PageHeader
        title={`Edit ${name}`}
        crumbs={[{ label: "Employees", href: "/employees" }, { label: name, href: `/employees/${id}` }, { label: "Edit" }]}
      />
      <Card>
        <CardContent>
          <EmployeeForm employeeId={id} defaultValues={employeeDefaults(e)} />
        </CardContent>
      </Card>
    </>
  );
}
