import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { employeeNames, participantOptions, shiftFormOptions, shiftFormValues } from "../../../data";
import { ShiftForm } from "../../../shift-form";

export const metadata: Metadata = { title: "Edit shift" };

export default async function EditShiftPage({ params }: PageProps<"/roster/shifts/[id]/edit">) {
  const { id } = await params;
  const session = await requireOrgSession();
  if (!can(session.active, "shifts.manage")) redirect(`/roster/shifts/${id}`);
  const { organisationId, timezone } = session.active;

  const [loaded, participants, names, options] = await Promise.all([
    shiftFormValues(id, organisationId, timezone),
    participantOptions(organisationId),
    employeeNames(organisationId),
    shiftFormOptions(organisationId, session.active.locationIds),
  ]);
  if (!loaded) notFound();
  if (["cancelled", "completed"].includes(loaded.shift.status)) redirect(`/roster/shifts/${id}`);

  // Keep currently linked participants selectable even if since archived/inactive.
  const known = new Set(participants.map((p) => p.id));
  const missing = loaded.values.participant_ids?.filter((pid) => !known.has(pid)) ?? [];
  const opts = [...participants, ...missing.map((pid) => ({ id: pid, name: "(archived participant)", address_line1: null, suburb: null, state: null, postcode: null }))];

  return (
    <>
      <PageHeader
        title={`Edit ${loaded.shift.title}`}
        crumbs={[{ label: "Roster", href: "/roster" }, { label: loaded.shift.title, href: `/roster/shifts/${id}` }, { label: "Edit" }]}
      />
      <Card>
        <CardContent>
          <ShiftForm
            shiftId={id}
            defaultValues={loaded.values}
            participants={opts}
            options={options}
            canOverride={can(session.active, "shifts.override_conflicts")}
            isDraft={loaded.shift.status === "draft"}
            employeeNames={names}
          />
        </CardContent>
      </Card>
    </>
  );
}
