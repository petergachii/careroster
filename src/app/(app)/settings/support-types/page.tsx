import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/domain";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { SupportTypeForm, type SupportTypeValues } from "./support-type-form";

export const metadata: Metadata = { title: "Support types" };

export default async function SupportTypesPage() {
  const session = await requireOrgSession();
  if (!can(session.active.role, "organisation.update")) redirect("/dashboard");
  const supabase = await createClient();
  const { data } = await supabase
    .from("support_types")
    .select("id, name, category, description, default_required_workers, worker_instructions, requires_checklist, billable, travel_billable, active, support_type_requirements(kind)")
    .eq("organisation_id", session.active.organisationId)
    .order("active", { ascending: false })
    .order("sort_order")
    .order("name");
  const types = (data ?? []).map((t) => ({
    ...t,
    requirements: (t.support_type_requirements as { kind: string }[]).map((r) => r.kind),
  })) as (SupportTypeValues & { id: string })[];

  return (
    <>
      <PageHeader title="Support types" crumbs={[{ label: "Settings", href: "/settings" }, { label: "Support types" }]} />
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Add a support type</CardTitle>
            <CardDescription>
              Support types describe the kind of service a shift delivers. They set default staffing, standard worker instructions and the credentials a worker must hold.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SupportTypeForm />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Your support types ({types.length})</CardTitle>
            <CardDescription>Deactivate a type to stop using it for new shifts; existing shifts keep it.</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {types.map((t) => (
              <details key={t.id} className="group rounded-lg border">
                <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-4 py-3 text-sm">
                  <span className="font-medium">{t.name}</span>
                  {!t.active && <Badge variant="secondary">Inactive</Badge>}
                  <span className="text-muted-foreground">
                    {label(t.category)} · {t.default_required_workers} worker{t.default_required_workers > 1 ? "s" : ""}
                    {t.requirements.length > 0 && ` · requires ${t.requirements.map(label).join(", ")}`}
                  </span>
                </summary>
                <div className="border-t p-4">
                  <SupportTypeForm values={t} />
                </div>
              </details>
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
