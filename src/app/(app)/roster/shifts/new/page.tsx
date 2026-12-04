import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import type { ShiftInput } from "@/lib/validation/shift";
import { employeeNames, participantOptions, shiftFormOptions, shiftFormValues } from "../../data";
import { ShiftForm } from "../../shift-form";

export const metadata: Metadata = { title: "New shift" };

const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isTime = (v: unknown): v is string => typeof v === "string" && /^\d{2}:\d{2}$/.test(v);

export default async function NewShiftPage({ searchParams }: PageProps<"/roster/shifts/new">) {
  const session = await requireOrgSession();
  if (!can(session.active, "shifts.manage")) redirect("/dashboard");
  const { organisationId, timezone } = session.active;
  const sp = await searchParams;

  const [participants, names, options] = await Promise.all([participantOptions(organisationId), employeeNames(organisationId), shiftFormOptions(organisationId, session.active.locationIds)]);
  const firstType = options.supportTypes.find((t) => t.active);

  let values: ShiftInput = {
    title: "",
    support_type_id: firstType?.id ?? "",
    contact_user_id: session.userId,
    status: "open",
    date: isDate(sp.date) ? sp.date : new Date().toLocaleDateString("en-CA", { timeZone: timezone }),
    start_time: isTime(sp.start) ? sp.start : "09:00",
    end_time: isTime(sp.end) ? sp.end : "12:00",
    participant_ids: typeof sp.participant === "string" ? [sp.participant] : [],
    // From a house roster: start the shift at that house.
    ...(typeof sp.location === "string" && options.locations.some((l) => l.id === sp.location) ? { service_location_id: sp.location } : {}),
    required_workers: 1,
    repeat: "none",
    by_weekday: [],
    repeat_end: "until",
  };
  let title = "New shift";

  // Duplicate an existing shift: copy everything except the date.
  if (typeof sp.duplicate === "string" && /^[0-9a-f-]{36}$/.test(sp.duplicate)) {
    const source = await shiftFormValues(sp.duplicate, organisationId, timezone);
    if (source) {
      values = { ...source.values, status: "open", date: isDate(sp.date) ? sp.date : source.values.date, duplicated_from: sp.duplicate };
      title = `Duplicate "${source.shift.title}"`;
    }
  }

  return (
    <>
      <PageHeader title={title} crumbs={[{ label: "Roster", href: "/roster" }, { label: title }]} />
      <Card>
        <CardContent>
          <ShiftForm
            shiftId={null}
            defaultValues={values}
            participants={participants}
            options={options}
            canOverride={can(session.active, "shifts.override_conflicts")}
            isDraft
            employeeNames={names}
          />
        </CardContent>
      </Card>
    </>
  );
}
