import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Pencil, ShieldAlert } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/domain";
import { ageFrom, formatDate, fullName } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ArchiveButton, ContactsPanel, PreferredWorkersPanel, SupportInfoForm } from "./panels";
import { AlertsPanel, GoalsPanel } from "./alerts-goals";

export const metadata: Metadata = { title: "Participant" };

export default async function ParticipantPage({ params }: PageProps<"/participants/[id]">) {
  const { id } = await params;
  const session = await requireOrgSession();
  if (!can(session.active, "participants.view")) redirect("/dashboard");
  const orgId = session.active.organisationId;
  const canManage = can(session.active, "participants.manage");
  const supabase = await createClient();

  const [{ data: p }, { data: info }, { data: contacts }, { data: preferred }, { data: employees }, { data: alerts }, { data: goals }] = await Promise.all([
    supabase.from("participants").select("*").eq("id", id).eq("organisation_id", orgId).maybeSingle(),
    supabase.from("participant_sensitive_info").select("*").eq("participant_id", id).maybeSingle(),
    supabase.from("participant_contacts").select("*").eq("participant_id", id).order("is_primary", { ascending: false }).order("full_name"),
    supabase.from("participant_preferred_workers").select("employee_id").eq("participant_id", id),
    supabase.from("employees").select("id, first_name, last_name, status").eq("organisation_id", orgId).neq("status", "inactive").order("last_name"),
    supabase.from("participant_alerts").select("id, severity, title, body, active").eq("participant_id", id).order("created_at"),
    supabase.from("participant_goals").select("id, goal, details, status").eq("participant_id", id).order("status").order("created_at"),
  ]);
  if (!p) notFound();

  const name = fullName(p);
  const age = ageFrom(p.date_of_birth);
  const address = [p.address_line1, p.address_line2, [p.suburb, p.state, p.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const preferredIds = new Set((preferred ?? []).map((r: { employee_id: string }) => r.employee_id));

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {name}
            <StatusBadge value={p.status} />
            {p.archived_at && <StatusBadge tone="neutral">Archived</StatusBadge>}
          </span>
        }
        description={[p.preferred_name ? `Legal name: ${p.first_name} ${p.last_name}` : null, p.source_batch_id ? `Imported from another system${p.source_reference ? ` (ID ${p.source_reference})` : ""} on ${new Date(p.created_at).toLocaleDateString("en-AU")}` : null].filter(Boolean).join(" · ") || undefined}
        crumbs={[{ label: "Participants", href: "/participants" }, { label: name }]}
        actions={
          canManage && (
            <>
              <Button asChild variant="outline">
                <Link href={`/participants/${id}/edit`}>
                  <Pencil /> Edit
                </Link>
              </Button>
              <ArchiveButton participantId={id} archived={Boolean(p.archived_at)} name={name} />
            </>
          )
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Alerts</CardTitle>
            <CardDescription>Restricted like support information. Shown first on every confirmed shift.</CardDescription>
          </CardHeader>
          <CardContent>
            <AlertsPanel participantId={id} alerts={alerts ?? []} canEdit={canManage} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[minmax(0,10rem)_1fr] gap-x-4 gap-y-3 text-sm">
              <dt className="text-muted-foreground">Date of birth</dt>
              <dd>
                {formatDate(p.date_of_birth)} {age !== null && <span className="text-muted-foreground">({age})</span>}
              </dd>
              <dt className="text-muted-foreground">NDIS number</dt>
              <dd className="font-mono">{p.ndis_number ?? "—"}</dd>
              <dt className="text-muted-foreground">Phone</dt>
              <dd>{p.phone ? <a href={`tel:${p.phone}`} className="text-primary hover:underline">{p.phone}</a> : "—"}</dd>
              <dt className="text-muted-foreground">Email</dt>
              <dd className="break-all">{p.email ?? "—"}</dd>
              <dt className="text-muted-foreground">Preferred contact</dt>
              <dd>{label(p.preferred_communication)}</dd>
              <dt className="text-muted-foreground">Address</dt>
              <dd>{address || "—"}</dd>
              <dt className="text-muted-foreground">Service started</dt>
              <dd>{formatDate(p.service_commencement_date)}</dd>
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <ShieldAlert className="size-4 text-primary" aria-hidden /> Support information
            </CardTitle>
            <CardDescription>
              Restricted. Support workers only see this while they are assigned to a shift with {p.preferred_name || p.first_name}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SupportInfoForm
              participantId={id}
              canEdit={canManage}
              values={{
                important_support_info: info?.important_support_info ?? "",
                support_requirements: info?.support_requirements ?? "",
                risk_information: info?.risk_information ?? "",
                worker_instructions: info?.worker_instructions ?? "",
                communication_preferences: info?.communication_preferences ?? "",
                support_preferences: info?.support_preferences ?? "",
              }}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Goals</CardTitle>
            <CardDescription>From the participant&apos;s plan. Restricted like support information.</CardDescription>
          </CardHeader>
          <CardContent>
            <GoalsPanel participantId={id} goals={goals ?? []} canEdit={canManage} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Emergency contacts</CardTitle>
          </CardHeader>
          <CardContent>
            <ContactsPanel participantId={id} contacts={contacts ?? []} canEdit={canManage} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Preferred support workers</CardTitle>
            <CardDescription>Used to suggest workers when rostering.</CardDescription>
          </CardHeader>
          <CardContent>
            <PreferredWorkersPanel
              participantId={id}
              canEdit={canManage}
              employees={(employees ?? []).map((e: { id: string; first_name: string; last_name: string }) => ({
                id: e.id,
                name: `${e.first_name} ${e.last_name}`,
                preferred: preferredIds.has(e.id),
              }))}
            />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
