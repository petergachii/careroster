import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { fullName } from "@/lib/format";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";
import { ParticipantForm } from "../../participant-form";

export const metadata: Metadata = { title: "Edit participant" };

export default async function EditParticipantPage({ params }: PageProps<"/participants/[id]/edit">) {
  const { id } = await params;
  const session = await requireOrgSession();
  if (!can(session.active.role, "participants.manage")) redirect(`/participants/${id}`);
  const supabase = await createClient();
  const { data: p } = await supabase
    .from("participants")
    .select("*")
    .eq("id", id)
    .eq("organisation_id", session.active.organisationId)
    .maybeSingle();
  if (!p) notFound();

  const v = (x: string | null) => x ?? "";
  return (
    <>
      <PageHeader
        title={`Edit ${fullName(p)}`}
        crumbs={[
          { label: "Participants", href: "/participants" },
          { label: fullName(p), href: `/participants/${id}` },
          { label: "Edit" },
        ]}
      />
      <Card>
        <CardContent>
          <ParticipantForm
            participantId={id}
            defaultValues={{
              first_name: p.first_name,
              last_name: p.last_name,
              preferred_name: v(p.preferred_name),
              date_of_birth: p.date_of_birth,
              ndis_number: v(p.ndis_number),
              email: v(p.email),
              phone: v(p.phone),
              address_line1: v(p.address_line1),
              address_line2: v(p.address_line2),
              suburb: v(p.suburb),
              state: v(p.state),
              postcode: v(p.postcode),
              preferred_communication: v(p.preferred_communication) as never,
              service_commencement_date: v(p.service_commencement_date),
              status: p.status,
            }}
          />
        </CardContent>
      </Card>
    </>
  );
}
