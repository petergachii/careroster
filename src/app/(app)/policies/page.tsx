import type { Metadata } from "next";
import { BookOpen } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { PlannedModule } from "@/components/modules/planned-module";

export const metadata: Metadata = { title: "Policies" };

export default async function PoliciesPage() {
  await requireOrgSession();
  return (
    <PlannedModule
      title="Policies"
      crumb="Workforce"
      icon={BookOpen}
      summary="Your organisation's policies, with staff acknowledgement."
      planned={[
        "Publish policies by category and upload the policy document.",
        "Keep every version, with review and expiry dates.",
        "Staff read and acknowledge each version; you see who has and when.",
        "Reminders before reviews are due, and a full audit record.",
      ]}
      meanwhile="use your organisation's current policy library and acknowledgement process."
    />
  );
}
