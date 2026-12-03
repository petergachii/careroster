import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { noteSettings } from "@/lib/notes/data";
import { getNoteAssistant } from "@/lib/ai/note-assistant";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { NoteSettingsForm, SectionRow } from "./forms";

export const metadata: Metadata = { title: "Progress note settings" };

export default async function NoteSettingsPage() {
  const session = await requireOrgSession();
  if (!can(session.active.role, "organisation.update")) redirect("/dashboard");
  const org = session.active.organisationId;
  const supabase = await createClient();
  const [{ data: sections }, { data: types }, settings] = await Promise.all([
    supabase.from("progress_note_sections").select("id, code, label, guidance, active, required, required_support_type_ids").eq("organisation_id", org).order("position"),
    supabase.from("support_types").select("id, name").eq("organisation_id", org).eq("active", true).order("sort_order"),
    noteSettings(org),
  ]);
  const status = getNoteAssistant().status();

  return (
    <>
      <PageHeader title="Progress note settings" crumbs={[{ label: "Settings", href: "/settings" }, { label: "Progress notes" }]} />
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Review and assistant</CardTitle>
          </CardHeader>
          <CardContent>
            <NoteSettingsForm requireApproval={settings.requireApproval} aiAssistant={settings.aiEnabled} aiReason={status.available ? "" : status.reason} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Sections</CardTitle>
            <CardDescription>
              Hide sections you don&apos;t use, and choose which are required — for every note or only for particular support types. Workers can always open the other
              sections.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-2">
            {(sections ?? []).map((s) => (
              <SectionRow key={s.id} section={s} supportTypes={types ?? []} />
            ))}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
