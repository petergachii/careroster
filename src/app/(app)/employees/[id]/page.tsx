import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { FileBadge, KeyRound, Pencil } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { canGrant } from "@/lib/auth/role-utils";
import { loadPermissionCatalogue, loadRoles } from "@/lib/roles";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/domain";
import { roleLabel, typeLabel } from "@/lib/houses";
import { todayIn } from "@/lib/documents";
import { formatDate, formatDateTime } from "@/lib/format";
import { CheckBadge } from "@/components/check-badge";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { InviteForm } from "../../settings/users/invite-form";
import { ActiveToggle, CertificationsPanel, QualificationsPanel } from "./panels";
import { RemoveEmployee } from "./remove-employee";
import { TimeAway, WeeklyAvailability } from "../../availability/availability-editor";
import { loadAvailability } from "../../availability/data";

export const metadata: Metadata = { title: "Employee" };

export default async function EmployeePage({ params }: PageProps<"/employees/[id]">) {
  const { id } = await params;
  const session = await requireOrgSession();
  if (!can(session.active, "employees.view")) redirect("/dashboard");
  const { organisationId, timezone } = session.active;
  const canManage = can(session.active, "employees.manage");
  const canInvite = can(session.active, "users.manage");
  const supabase = await createClient();

  const [{ data: e }, { data: quals }, { data: certs }, { data: invite }, roles, catalogue] = await Promise.all([
    supabase.from("employees").select("*").eq("id", id).eq("organisation_id", organisationId).maybeSingle(),
    supabase.from("employee_qualifications").select("*").eq("employee_id", id).order("completed_on", { ascending: false }),
    supabase.from("employee_certifications").select("*").eq("employee_id", id).order("expires_on", { ascending: true, nullsFirst: false }),
    canInvite
      ? supabase
          .from("invitations")
          .select("email, expires_at")
          .eq("employee_id", id)
          .is("accepted_at", null)
          .is("revoked_at", null)
          .gt("expires_at", new Date().toISOString())
          .maybeSingle()
      : Promise.resolve({ data: null }),
    canInvite ? loadRoles(organisationId) : Promise.resolve([]),
    canInvite ? loadPermissionCatalogue() : Promise.resolve([]),
  ]);
  if (!e) notFound();
  const availability = await loadAvailability(id, timezone);
  const { data: houses } = await supabase
    .from("house_assignments")
    .select("id, location_id, assignment_type, team_role, starts_on, ends_on, service_locations(name)")
    .eq("employee_id", id)
    .order("starts_on", { ascending: false });

  const name = `${e.first_name} ${e.last_name}`;
  const address = [e.address_line1, [e.suburb, e.state, e.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ");

  if (e.removed_at) {
    // Removed: read-only. Kept because rosters, notes and payment records refer to it.
    return (
      <>
        <PageHeader
          title={
            <span className="flex flex-wrap items-center gap-3">
              {name} <StatusBadge tone="neutral">Removed</StatusBadge>
            </span>
          }
          crumbs={[{ label: "Employees", href: "/employees?status=removed" }, { label: name }]}
        />
        <div className="grid max-w-3xl gap-6">
          <p className="rounded-lg border bg-muted/40 p-4 text-sm">
            Removed on {formatDate(e.removed_at.slice(0, 10))}. They have no access, and their contact details and documents have been deleted. This record is kept
            because their shifts, attendance and progress notes are part of participants&apos; and the organisation&apos;s records. It will be anonymised
            {e.purge_after ? ` on ${formatDate(e.purge_after)}` : ""}.{e.purged_at ? " It has now been anonymised." : ""}
          </p>
          <Card>
            <CardHeader>
              <CardTitle>Kept details</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[minmax(0,12rem)_1fr] gap-x-4 gap-y-3 text-sm">
                <dt className="text-muted-foreground">Position</dt>
                <dd>{e.position ?? "—"}</dd>
                <dt className="text-muted-foreground">Employment</dt>
                <dd>
                  {label(e.employment_type)} · started {formatDate(e.commencement_date)}
                  {e.deactivated_at && ` · finished ${formatDate(e.deactivated_at.slice(0, 10))}`}
                </dd>
                <dt className="text-muted-foreground">Address</dt>
                <dd>{address || "—"}</dd>
                <dt className="text-muted-foreground">Worker Screening Check</dt>
                <dd>
                  {e.ndis_screening_number ?? "—"} · {label(e.ndis_screening_status)}
                  {e.ndis_screening_expiry && ` · expires ${formatDate(e.ndis_screening_expiry)}`}
                </dd>
                <dt className="text-muted-foreground">Working with Children Check</dt>
                <dd>
                  {e.wwcc_number ?? "—"} · {label(e.wwcc_status)}
                </dd>
              </dl>
            </CardContent>
          </Card>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {name} <StatusBadge value={e.status} />
          </span>
        }
        description={[e.position, label(e.employment_type), e.source_batch_id ? `Imported from another system${e.source_reference ? ` (ID ${e.source_reference})` : ""} on ${new Date(e.created_at).toLocaleDateString("en-AU")}` : null].filter(Boolean).join(" · ")}
        crumbs={[{ label: "Employees", href: "/employees" }, { label: name }]}
        actions={
          (canManage || canInvite || can(session.active, "documents.view")) && (
            <>
              {can(session.active, "documents.view") && (
                <Button asChild variant="outline">
                  <Link href={`/employees/${id}/documents`}>
                    <FileBadge /> Documents
                  </Link>
                </Button>
              )}
              {canManage && (
                <>
                  <Button asChild variant="outline">
                    <Link href={`/employees/${id}/edit`}>
                      <Pencil /> Edit
                    </Link>
                  </Button>
                  <ActiveToggle employeeId={id} active={e.status !== "inactive"} name={name} />
                </>
              )}
              {canInvite && <RemoveEmployee employeeId={id} name={name} />}
            </>
          )
        }
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Details</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[minmax(0,10rem)_1fr] gap-x-4 gap-y-3 text-sm">
              <dt className="text-muted-foreground">Mobile</dt>
              <dd>{e.phone ? <a href={`tel:${e.phone}`} className="text-primary hover:underline">{e.phone}</a> : "—"}</dd>
              <dt className="text-muted-foreground">Email</dt>
              <dd className="break-all">{e.email ?? "—"}</dd>
              <dt className="text-muted-foreground">Address</dt>
              <dd>{address || "—"}</dd>
              <dt className="text-muted-foreground">Start date</dt>
              <dd>{formatDate(e.commencement_date)}</dd>
              <dt className="text-muted-foreground">Skills</dt>
              <dd>{e.skills?.length ? e.skills.join(", ") : "—"}</dd>
              <dt className="text-muted-foreground">Preferred locations</dt>
              <dd>{e.preferred_locations?.length ? e.preferred_locations.join(", ") : "—"}</dd>
              <dt className="text-muted-foreground">Preferred hours</dt>
              <dd>{e.preferred_weekly_hours != null ? `${e.preferred_weekly_hours} per week` : "—"}</dd>
            </dl>
            {e.experience_summary && <p className="mt-4 text-sm whitespace-pre-wrap text-muted-foreground">{e.experience_summary}</p>}
          </CardContent>
        </Card>

        <div className="grid content-start gap-6">
          <Card>
            <CardHeader>
              <CardTitle>Worker checks</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid gap-4 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <dt>
                    <div className="font-medium">NDIS Worker Screening Check</div>
                    <div className="text-muted-foreground">
                      {e.ndis_screening_number ?? "No clearance number"} · Expires {formatDate(e.ndis_screening_expiry)}
                    </div>
                  </dt>
                  <dd>
                    <CheckBadge status={e.ndis_screening_status} expiry={e.ndis_screening_expiry} />
                  </dd>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <dt>
                    <div className="font-medium">Working with Children Check</div>
                    <div className="text-muted-foreground">
                      {e.wwcc_number ?? "No card number"} · Expires {formatDate(e.wwcc_expiry)}
                    </div>
                  </dt>
                  <dd>
                    <CheckBadge status={e.wwcc_status} expiry={e.wwcc_expiry} />
                  </dd>
                </div>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <KeyRound className="size-4 text-primary" aria-hidden /> Sign-in access
              </CardTitle>
              <CardDescription>
                {e.user_id
                  ? "This employee signs in to CareRoster to see their shifts."
                  : "Invite this employee so they can see their shifts and respond to offers."}
              </CardDescription>
            </CardHeader>
            {!e.user_id && canInvite && (
              <CardContent className="grid gap-3">
                {invite && (
                  <p className="text-sm text-muted-foreground">
                    An invitation to {invite.email} is open until {formatDateTime(invite.expires_at, timezone)}. Creating a new
                    one replaces it.
                  </p>
                )}
                {e.email ? (
                  <InviteForm
                    employeeId={id}
                    defaultEmail={e.email}
                    roles={roles.filter((r) => r.active).map((r) => ({ id: r.id, name: r.name, grantable: canGrant(session.active, r, catalogue) }))}
                    defaultRoleId={roles.find((r) => r.systemKey === "support_worker")?.id}
                    lockEmail
                  />
                ) : (
                  <p className="text-sm">Add an email address to this employee first.</p>
                )}
              </CardContent>
            )}
          </Card>
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Weekly availability</CardTitle>
            <CardDescription>Used for conflict checks when rostering.</CardDescription>
          </CardHeader>
          <CardContent>
            <WeeklyAvailability employeeId={id} data={availability} canEdit={canManage} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Leave and unavailable dates</CardTitle>
          </CardHeader>
          <CardContent>
            <TimeAway employeeId={id} data={availability} canEdit={canManage} canRemoveApproved />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Certifications and training</CardTitle>
            <CardDescription>First aid, CPR and other training, with expiry dates.</CardDescription>
          </CardHeader>
          <CardContent>
            <CertificationsPanel employeeId={id} records={certs ?? []} canEdit={canManage} />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Houses</CardTitle>
            <CardDescription>House teams this employee is or was on. Managed from each house&apos;s page.</CardDescription>
          </CardHeader>
          <CardContent>
            {houses && houses.length ? (
              <ul className="grid gap-2 text-sm">
                {houses.map((h) => {
                  const loc = h.service_locations as unknown as { name: string } | null;
                  const ended = h.ends_on !== null && h.ends_on < todayIn(timezone);
                  return (
                    <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 last:border-0">
                      <span>
                        <Link href={`/houses/${h.location_id}`} className="font-medium text-primary hover:underline">
                          {loc?.name ?? "House"}
                        </Link>{" "}
                        <span className="text-muted-foreground">
                          · {typeLabel(h.assignment_type)}
                          {h.team_role !== "member" && ` · ${roleLabel(h.team_role)}`} · {formatDate(h.starts_on)}
                          {h.ends_on && ` to ${formatDate(h.ends_on)}`}
                        </span>
                      </span>
                      {ended && <StatusBadge tone="neutral">Ended</StatusBadge>}
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">Not on any house team.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Qualifications</CardTitle>
          </CardHeader>
          <CardContent>
            <QualificationsPanel employeeId={id} records={quals ?? []} canEdit={canManage} />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
