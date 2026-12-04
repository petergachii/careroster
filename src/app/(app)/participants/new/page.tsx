import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { ParticipantForm } from "../participant-form";

export const metadata: Metadata = { title: "Add participant" };

export default async function NewParticipantPage() {
  const session = await requireOrgSession();
  if (!can(session.active, "participants.manage") || session.active.locationIds !== null) redirect("/participants");
  return (
    <>
      <PageHeader
        title="Add participant"
        description="You can add emergency contacts, support information and preferred workers after saving."
        crumbs={[{ label: "Participants", href: "/participants" }, { label: "Add" }]}
      />
      <Card>
        <CardContent>
          <ParticipantForm
            participantId={null}
            defaultValues={{
              first_name: "",
              last_name: "",
              preferred_name: "",
              date_of_birth: "",
              ndis_number: "",
              email: "",
              phone: "",
              address_line1: "",
              address_line2: "",
              suburb: "",
              state: "",
              postcode: "",
              preferred_communication: "",
              service_commencement_date: "",
              status: "active",
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
