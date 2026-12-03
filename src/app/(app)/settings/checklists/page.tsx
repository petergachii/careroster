import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ListChecks } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { fullName } from "@/lib/format";
import { label } from "@/lib/domain";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { AddItemForm, RemoveItemButton, TemplateForm, type TemplateValues } from "./forms";

export const metadata: Metadata = { title: "Shift checklists" };

type Item = { id: string; position: number; label: string; guidance: string | null; requires_explanation: boolean; required_credential: string | null };

export default async function ChecklistsPage() {
  const session = await requireOrgSession();
  if (!can(session.active.role, "organisation.update")) redirect("/dashboard");
  const org = session.active.organisationId;
  const supabase = await createClient();
  const [{ data: templates }, { data: types }, { data: people }] = await Promise.all([
    supabase
      .from("checklist_templates")
      .select("id, name, description, support_type_id, participant_id, active, checklist_template_items(id, position, label, guidance, requires_explanation, required_credential)")
      .eq("organisation_id", org)
      .order("active", { ascending: false })
      .order("name"),
    supabase.from("support_types").select("id, name").eq("organisation_id", org).eq("active", true).order("sort_order"),
    supabase.from("participants").select("id, first_name, last_name, preferred_name").eq("organisation_id", org).is("archived_at", null).order("last_name"),
  ]);
  const supportTypes = (types ?? []) as { id: string; name: string }[];
  const participants = (people ?? []).map((p) => ({ id: p.id, name: fullName(p) }));
  const typeName = Object.fromEntries(supportTypes.map((t) => [t.id, t.name]));
  const personName = Object.fromEntries(participants.map((p) => [p.id, p.name]));
  const list = (templates ?? []) as (TemplateValues & { id: string; checklist_template_items: Item[] })[];

  return (
    <>
      <PageHeader title="Shift checklists" crumbs={[{ label: "Settings", href: "/settings" }, { label: "Shift checklists" }]} />
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>New checklist</CardTitle>
            <CardDescription>
              Checklists are copied onto a shift when the worker starts it, so editing one here never changes past shifts. Each task is answered as completed, not
              completed, not applicable, participant declined or unable to complete.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <TemplateForm supportTypes={supportTypes} participants={participants} />
          </CardContent>
        </Card>
        {list.length === 0 ? (
          <EmptyState icon={ListChecks} title="No checklists yet" description="Create one for a support type (e.g. personal care) or for a participant's routine." />
        ) : (
          list.map((t) => {
            const items = [...t.checklist_template_items].sort((a, b) => a.position - b.position);
            return (
              <Card key={t.id}>
                <CardHeader>
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    {t.name}
                    {!t.active && <Badge variant="secondary">Inactive</Badge>}
                  </CardTitle>
                  <CardDescription>
                    {[t.support_type_id && `Support type: ${typeName[t.support_type_id] ?? "—"}`, t.participant_id && `Participant: ${personName[t.participant_id] ?? "—"}`]
                      .filter(Boolean)
                      .join(" · ")}
                  </CardDescription>
                </CardHeader>
                <CardContent className="grid gap-4">
                  {items.length ? (
                    <ol className="grid gap-2 text-sm">
                      {items.map((i, n) => (
                        <li key={i.id} className="flex items-start justify-between gap-2 border-b pb-2 last:border-0">
                          <span>
                            <span className="font-medium">
                              {n + 1}. {i.label}
                            </span>
                            {i.required_credential && <Badge variant="outline" className="ml-2">Needs {label(i.required_credential)}</Badge>}
                            {i.guidance && <span className="block text-muted-foreground">{i.guidance}</span>}
                            {!i.requires_explanation && <span className="block text-xs text-muted-foreground">No explanation required</span>}
                          </span>
                          <RemoveItemButton itemId={i.id} labelText={i.label} />
                        </li>
                      ))}
                    </ol>
                  ) : (
                    <p className="text-sm text-muted-foreground">No tasks yet.</p>
                  )}
                  <AddItemForm templateId={t.id} />
                  <details className="rounded-lg border">
                    <summary className="cursor-pointer px-3 py-2 text-sm">Edit checklist details</summary>
                    <div className="border-t p-3">
                      <TemplateForm values={t} supportTypes={supportTypes} participants={participants} />
                    </div>
                  </details>
                </CardContent>
              </Card>
            );
          })
        )}
      </div>
    </>
  );
}
