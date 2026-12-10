import type { Metadata } from "next";
import { ShieldAlert } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { PlannedModule } from "@/components/modules/planned-module";

export const metadata: Metadata = { title: "Incidents" };

export default async function IncidentsPage() {
  await requireOrgSession();
  return (
    <PlannedModule
      title="Incidents"
      crumb="Houses"
      icon={ShieldAlert}
      summary="Incident reports, kept separate from progress notes."
      planned={[
        "Report an incident from inside your shift, linked to the shift, participant, house and staff involved.",
        "Record what happened, when, the immediate actions taken, who was notified and follow-up needed.",
        "Submitted reports can't be edited or deleted; corrections go through an authorised, audited process.",
        "Authorised staff review, assign and follow up incidents, with a full history.",
        "A progress note never turns into an incident report automatically.",
      ]}
      meanwhile="follow your organisation's incident procedure and tell your supervisor straight away. In an emergency, call 000."
    />
  );
}
