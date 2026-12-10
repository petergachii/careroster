import type { Metadata } from "next";
import { MessageSquareHeart } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { PlannedModule } from "@/components/modules/planned-module";

export const metadata: Metadata = { title: "Feedback" };

export default async function FeedbackPage() {
  await requireOrgSession();
  return (
    <PlannedModule
      title="Feedback"
      crumb="Houses"
      icon={MessageSquareHeart}
      summary="General feedback and suggestions to improve the service. Separate from complaints and incidents."
      planned={[
        "Share feedback or a suggestion, optionally about a house or service.",
        "Choose who can see it, and keep sensitive feedback restricted.",
        "Managers acknowledge feedback and record what changed as a result.",
      ]}
      meanwhile="pass feedback to your supervisor or coordinator. If it's a complaint or an incident, use your organisation's procedure for those."
    />
  );
}
