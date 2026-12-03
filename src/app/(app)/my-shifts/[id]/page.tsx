import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CalendarClock, Lock, MapPin, Phone, ShieldAlert, UserRound } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getMyEmployee } from "@/lib/auth/employee";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/domain";
import { fullName } from "@/lib/format";
import { formatShiftTime } from "@/lib/tz";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { RespondButtons } from "../respond-buttons";

export const metadata: Metadata = { title: "Shift" };

type Participant = { id: string; first_name: string; last_name: string; preferred_name: string | null; phone: string | null; preferred_communication: string | null };

/**
 * What a support worker sees for their own shift. Every query runs under
 * RLS: participant details appear only while the worker is allocated, and
 * support/risk information only once they've accepted or been assigned.
 */
export default async function MyShiftPage({ params }: PageProps<"/my-shifts/[id]">) {
  const { id } = await params;
  const session = await requireOrgSession();
  if (!can(session.active.role, "shifts.respond")) redirect(`/roster/shifts/${id}`);
  const { organisationId, timezone } = session.active;
  const me = await getMyEmployee(organisationId, session.userId);
  if (!me) notFound();

  const supabase = await createClient();
  const [{ data: s }, { data: mine }] = await Promise.all([
    supabase.from("shifts").select("id, title, category, status, starts_at, ends_at, description, location_name, address_line1, suburb, state, postcode").eq("id", id).maybeSingle(),
    supabase.from("shift_assignments").select("id, status").eq("shift_id", id).eq("employee_id", me.id).maybeSingle(),
  ]);
  if (!s || !mine) notFound();

  const { data: sp } = await supabase
    .from("shift_participants")
    .select("participants(id, first_name, last_name, preferred_name, phone, preferred_communication)")
    .eq("shift_id", id);
  const people = (sp ?? [])
    .map((r: { participants: Participant | Participant[] | null }) => (Array.isArray(r.participants) ? r.participants[0] : r.participants))
    .filter(Boolean) as Participant[];
  const ids = people.map((p) => p.id);

  const [{ data: info }, { data: contacts }] = await Promise.all([
    ids.length ? supabase.from("participant_sensitive_info").select("participant_id, important_support_info, support_requirements, risk_information").in("participant_id", ids) : Promise.resolve({ data: [] }),
    ids.length ? supabase.from("participant_contacts").select("participant_id, full_name, relationship, phone, is_primary").in("participant_id", ids).order("is_primary", { ascending: false }) : Promise.resolve({ data: [] }),
  ]);

  const t = formatShiftTime(s.starts_at, s.ends_at, timezone);
  const address = [s.address_line1, [s.suburb, s.state, s.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const confirmed = ["assigned", "accepted"].includes(mine.status);

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {s.title} <StatusBadge value={s.status === "cancelled" ? "cancelled" : mine.status} />
          </span>
        }
        description={label(s.category)}
        crumbs={[{ label: "My shifts", href: "/my-shifts" }, { label: s.title }]}
      />

      {s.status !== "cancelled" && ["offered", "assigned"].includes(mine.status) && (
        <div className="mb-6 rounded-xl border bg-card p-4">
          <p className="mb-3 text-sm">{mine.status === "offered" ? "You've been offered this shift." : "You've been assigned this shift. Please confirm."}</p>
          <RespondButtons assignmentId={mine.id} status={mine.status} />
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardContent className="grid gap-4 text-sm">
            <div className="flex gap-3">
              <CalendarClock className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div>
                <div className="font-medium">{t.day}</div>
                <div className="text-muted-foreground">{t.range}</div>
              </div>
            </div>
            <div className="flex gap-3">
              <MapPin className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div>
                <div>{s.location_name ?? "Location not set"}</div>
                {address && (
                  <a
                    className="text-primary hover:underline"
                    href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {address}
                  </a>
                )}
              </div>
            </div>
            {s.description && <p className="whitespace-pre-wrap text-muted-foreground">{s.description}</p>}
          </CardContent>
        </Card>

        {people.map((p) => {
          const i = (info ?? []).find((x: { participant_id: string }) => x.participant_id === p.id) as
            | { important_support_info: string | null; support_requirements: string | null; risk_information: string | null }
            | undefined;
          const cs = (contacts ?? []).filter((c: { participant_id: string }) => c.participant_id === p.id) as {
            full_name: string;
            relationship: string | null;
            phone: string | null;
          }[];
          return (
            <Card key={p.id}>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <UserRound className="size-4 text-primary" aria-hidden /> {fullName(p)}
                </CardTitle>
              </CardHeader>
              <CardContent className="grid gap-4 text-sm">
                {p.preferred_communication && <div className="text-muted-foreground">Prefers communication by {label(p.preferred_communication).toLowerCase()}</div>}
                {confirmed && i ? (
                  <div className="grid gap-3 rounded-lg bg-secondary/60 p-3">
                    <div className="flex items-center gap-2 font-medium">
                      <ShieldAlert className="size-4 text-primary" aria-hidden /> Support information
                    </div>
                    {[
                      ["Important", i.important_support_info],
                      ["Support needs", i.support_requirements],
                      ["Risks and management", i.risk_information],
                    ].map(([h, v]) =>
                      v ? (
                        <div key={h as string}>
                          <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{h}</div>
                          <p className="whitespace-pre-wrap">{v}</p>
                        </div>
                      ) : null,
                    )}
                  </div>
                ) : (
                  <p className="flex items-center gap-2 text-muted-foreground">
                    <Lock className="size-4" aria-hidden />
                    {confirmed ? "No support information recorded." : "Support information is shown once you accept the shift."}
                  </p>
                )}
                {cs.length > 0 && (
                  <div className="grid gap-1">
                    <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Emergency contacts</div>
                    {cs.map((c, idx) => (
                      <div key={idx}>
                        {c.full_name}
                        {c.relationship && <span className="text-muted-foreground"> ({c.relationship})</span>}
                        {c.phone && (
                          <a href={`tel:${c.phone}`} className="ml-2 inline-flex items-center gap-1 text-primary hover:underline">
                            <Phone className="size-3.5" aria-hidden /> {c.phone}
                          </a>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>
    </>
  );
}
