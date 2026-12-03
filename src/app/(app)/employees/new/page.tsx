import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { EmployeeForm } from "../employee-form";
import { employeeDefaults } from "../defaults";

export const metadata: Metadata = { title: "Add employee" };

export default async function NewEmployeePage() {
  const session = await requireOrgSession();
  if (!can(session.active.role, "employees.manage")) redirect("/employees");
  return (
    <>
      <PageHeader
        title="Add employee"
        description="After saving, you can add qualifications and certifications, and invite them to sign in."
        crumbs={[{ label: "Employees", href: "/employees" }, { label: "Add" }]}
      />
      <Card>
        <CardContent>
          <EmployeeForm employeeId={null} defaultValues={employeeDefaults()} />
        </CardContent>
      </Card>
    </>
  );
}
