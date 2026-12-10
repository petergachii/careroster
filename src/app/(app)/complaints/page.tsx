import type { Metadata } from "next";
import { MessageSquareWarning } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { PlannedModule } from "@/components/modules/planned-module";

export const metadata: Metadata = { title: "Complaints" };

export default async function ComplaintsPage() {
  await requireOrgSession();
  return (
    <PlannedModule
      title="Complaints"
      crumb="Houses"
      icon={MessageSquareWarning}
      summary="Formal complaints from staff, participants, representatives and others."
      planned={[
        "Record a complaint and its category, linked to a participant, house or staff member where appropriate.",
        "Confidential: only the people assigned and authorised reviewers can see it.",
        "Assign a reviewer, track investigation and follow-up, and record the resolution.",
        "A full audit history of every change.",
      ]}
      meanwhile="raise complaints through your organisation's complaints process. Participants can also contact the NDIS Quality and Safeguards Commission."
    />
  );
}
