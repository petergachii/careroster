import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import type { DocumentCategory } from "@/lib/documents";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Card, CardContent } from "@/components/ui/card";
import { CategoryForm } from "./category-form";

export const metadata: Metadata = { title: "Document categories" };

const EXPIRY: Record<string, string> = { required: "Expiry required", optional: "Expiry optional", none: "No expiry" };

export default async function DocumentSettingsPage() {
  const session = await requireOrgSession();
  if (!can(session.active, "documents.configure")) redirect("/settings");
  const supabase = await createClient();
  const { data } = await supabase
    .from("document_categories")
    .select("*")
    .eq("organisation_id", session.active.organisationId)
    .order("active", { ascending: false })
    .order("sort_order")
    .order("name");
  const categories = (data ?? []) as DocumentCategory[];

  return (
    <>
      <PageHeader
        title="Document categories"
        description="What employees and managers can upload, and the rules for each."
        crumbs={[{ label: "Settings", href: "/settings" }, { label: "Documents" }]}
        actions={<CategoryForm />}
      />
      <Card className="py-0">
        <CardContent className="grid divide-y p-0">
          {categories.map((c) => (
            <div key={c.id} className="grid gap-2 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="grid gap-1">
                  <span className="font-medium">
                    {c.name} {!c.active && <StatusBadge tone="neutral">Not in use</StatusBadge>}
                  </span>
                  {c.description && <span className="text-sm text-muted-foreground">{c.description}</span>}
                  <span className="flex flex-wrap gap-1.5 text-xs">
                    <StatusBadge tone="neutral">{EXPIRY[c.expiry_rule]}</StatusBadge>
                    {c.required && <StatusBadge tone="info">Required for everyone</StatusBadge>}
                    <StatusBadge tone="neutral">{c.requires_review ? "Reviewed" : "No review"}</StatusBadge>
                    <StatusBadge tone="neutral">
                      {!c.employee_can_view ? "Hidden from employees" : c.employee_can_upload ? "Employees upload" : "Managers upload"}
                    </StatusBadge>
                    {c.restricted && <StatusBadge tone="warning">Restricted</StatusBadge>}
                    {c.blocks_rostering && <StatusBadge tone="info">Needed to be rostered</StatusBadge>}
                  </span>
                </div>
                <CategoryForm category={c} />
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </>
  );
}
