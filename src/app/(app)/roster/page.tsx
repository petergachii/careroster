import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CircleCheck, Plus } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { participantOptions } from "./data";
import { RosterCalendar } from "./roster-calendar";
import "./calendar.css";

export const metadata: Metadata = { title: "Roster" };

export default async function RosterPage({ searchParams }: PageProps<"/roster">) {
  const session = await requireOrgSession();
  if (!can(session.active.role, "shifts.view_all")) redirect("/dashboard");
  const { organisationId, timezone, role } = session.active;
  const sp = await searchParams;
  const date = typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : undefined;
  const created = typeof sp.created === "string" ? Number(sp.created) : 0;

  const supabase = await createClient();
  const [{ data: employees }, participants] = await Promise.all([
    supabase.from("employees").select("id, first_name, last_name").eq("organisation_id", organisationId).neq("status", "inactive").order("last_name"),
    participantOptions(organisationId),
  ]);
  const canEdit = can(role, "shifts.manage");

  return (
    <>
      <PageHeader
        title="Roster"
        description={`Times shown in ${timezone.replace("Australia/", "").replace("_", " ")} time. Drag a shift to move it, or select an empty slot to create one.`}
        crumbs={[{ label: "Roster" }]}
        actions={
          canEdit && (
            <Button asChild>
              <Link href={`/roster/shifts/new${date ? `?date=${date}` : ""}`}>
                <Plus /> New shift
              </Link>
            </Button>
          )
        }
      />
      {created > 1 && (
        <Alert variant="success" className="mb-4">
          <CircleCheck aria-hidden />
          <AlertDescription>{created} shifts created in the series.</AlertDescription>
        </Alert>
      )}
      <RosterCalendar
        employees={(employees ?? []).map((e) => ({ id: e.id, name: `${e.first_name} ${e.last_name}` }))}
        participants={participants.map((p) => ({ id: p.id, name: p.name }))}
        initialDate={date}
        canEdit={canEdit}
      />
    </>
  );
}
