import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { CalendarClock, ClipboardList, Lock, MapPin, Phone, ShieldAlert, Target, UserRound } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getMyEmployee } from "@/lib/auth/employee";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/domain";
import { fullName } from "@/lib/format";
import { formatShiftTime } from "@/lib/tz";
import { PageHeader } from "@/components/page-header";
import { ParticipantAlerts, type ParticipantAlert } from "@/components/participant-alerts";
import { StatusBadge } from "@/components/status-badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { RespondButtons } from "../respond-buttons";
import { CantAttendButton } from "../cant-attend";
import { AttendancePanel, type MyAttendance } from "./attendance-panel";
import { ChecklistPanel } from "@/components/checklist-panel";
import { loadShiftChecklists } from "@/lib/checklists";
import { noteSections, noteSettings } from "@/lib/notes/data";
import { getNoteAssistant } from "@/lib/ai/note-assistant";
import { ProgressNoteEditor, type EditorNote } from "@/components/progress-note-editor";

export const metadata: Metadata = { title: "Shift" };

type Participant = { id: string; first_name: string; last_name: string; preferred_name: string | null; phone: string | null; preferred_communication: string | null };
type Info = {
  participant_id: string;
  important_support_info: string | null;
  support_requirements: string | null;
  risk_information: string | null;
  worker_instructions: string | null;
  communication_preferences: string | null;
  support_preferences: string | null;
};
type One<T> = T | T[] | null;
const first = <T,>(v: One<T>) => (Array.isArray(v) ? v[0] : v) ?? null;

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</div>
      <div className="mt-0.5 whitespace-pre-wrap">{children}</div>
    </div>
  );
}

/**
 * What a support worker sees for their own shift. Every query runs under
 * RLS: participant details appear only while the worker is allocated, and
 * support information, alerts and goals only once they've accepted or been assigned.
 */
export default async function MyShiftPage({ params }: PageProps<"/my-shifts/[id]">) {
  const { id } = await params;
  const session = await requireOrgSession();
  if (!can(session.active, "shifts.respond")) redirect(`/roster/shifts/${id}`);
  const { organisationId, timezone } = session.active;
  const me = await getMyEmployee(organisationId, session.userId);
  if (!me) notFound();

  const supabase = await createClient();
  const [{ data: s }, { data: mine }, { data: org }] = await Promise.all([
    supabase
      .from("shifts")
      .select(
        "id, title, category, status, starts_at, ends_at, description, location_name, address_line1, suburb, state, postcode, contact_user_id, support_type_id, " +
          "support_types(name, worker_instructions, requires_checklist), service_locations(name, phone)",
      )
      .eq("id", id)
      .maybeSingle(),
    supabase.from("shift_assignments").select("id, status").eq("shift_id", id).eq("employee_id", me.id).maybeSingle(),
    supabase.from("organisations").select("phone, attendance_location_enabled").eq("id", organisationId).single(),
  ]);
  if (!s || !mine) notFound();
  const shift = s as unknown as {
    id: string; title: string; category: string; status: string; starts_at: string; ends_at: string; description: string | null;
    location_name: string | null; address_line1: string | null; suburb: string | null; state: string | null; postcode: string | null;
    contact_user_id: string | null;
    support_type_id: string | null;
    support_types: One<{ name: string; worker_instructions: string | null; requires_checklist: boolean }>;
    service_locations: One<{ name: string; phone: string | null }>;
  };
  const supportType = first(shift.support_types);
  const location = first(shift.service_locations);

  const [{ data: sp }, { data: contact }, { data: attendance }] = await Promise.all([
    supabase.from("shift_participants").select("participants(id, first_name, last_name, preferred_name, phone, preferred_communication)").eq("shift_id", id),
    shift.contact_user_id ? supabase.from("user_profiles").select("full_name, phone").eq("id", shift.contact_user_id).maybeSingle() : Promise.resolve({ data: null }),
    supabase.from("shift_attendance").select("clock_in_at, clock_out_at, worked_minutes, shift_completed, incomplete_tasks").eq("assignment_id", mine.id).maybeSingle(),
  ]);
  const people = (sp ?? []).map((r: { participants: One<Participant> }) => first(r.participants)).filter(Boolean) as Participant[];
  const ids = people.map((p) => p.id);
  const none = Promise.resolve({ data: [] as never[] });

  const [{ data: info }, { data: contacts }, { data: alerts }, { data: goals }] = await Promise.all([
    ids.length
      ? supabase.from("participant_sensitive_info").select("participant_id, important_support_info, support_requirements, risk_information, worker_instructions, communication_preferences, support_preferences").in("participant_id", ids)
      : none,
    ids.length ? supabase.from("participant_contacts").select("participant_id, full_name, relationship, phone, is_primary").in("participant_id", ids).order("is_primary", { ascending: false }) : none,
    ids.length ? supabase.from("participant_alerts").select("id, participant_id, severity, title, body").in("participant_id", ids).eq("active", true) : none,
    ids.length ? supabase.from("participant_goals").select("id, participant_id, goal, details").in("participant_id", ids).eq("status", "active") : none,
  ]);

  const confirmedNow = ["assigned", "accepted"].includes(mine.status);
  const checklists = confirmedNow ? await loadShiftChecklists(shift.id, timezone) : [];
  const att = attendance as MyAttendance;
  const notesOpen = confirmedNow && !["cancelled", "draft"].includes(shift.status) && new Date(shift.starts_at).getTime() - 15 * 60_000 <= new Date().getTime();
  const [sections, settings, { data: myNotes }] = notesOpen
    ? await Promise.all([
        noteSections(organisationId, shift.support_type_id),
        noteSettings(organisationId),
        supabase.from("progress_notes").select("id, participant_id, status, content, version, review_comment").eq("assignment_id", mine.id),
      ])
    : [[], { aiEnabled: false, requireApproval: false }, { data: [] }];
  const assistantStatus = getNoteAssistant().status();
  const checklistOpen = Boolean(att?.clock_in_at) && (!att?.clock_out_at || new Date(att.clock_out_at).getTime() + 12 * 3600_000 > new Date().getTime());
  const t = formatShiftTime(shift.starts_at, shift.ends_at, timezone);
  const address = [shift.address_line1, [shift.suburb, shift.state, shift.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const confirmed = ["assigned", "accepted"].includes(mine.status);
  const cancelled = shift.status === "cancelled" || mine.status === "cancelled";
  const allAlerts = (alerts ?? []) as (ParticipantAlert & { participant_id: string })[];
  const contactPhone = contact?.phone || location?.phone || org?.phone || null;

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-3">
            {shift.title} <StatusBadge value={shift.status === "cancelled" ? "cancelled" : mine.status} />
          </span>
        }
        description={supportType?.name ?? label(shift.category)}
        crumbs={[{ label: "My shifts", href: "/my-shifts" }, { label: shift.title }]}
      />

      {!cancelled && ["offered", "assigned"].includes(mine.status) && (
        <div className="mb-6 rounded-xl border bg-card p-4">
          <p className="mb-3 text-sm">{mine.status === "offered" ? "You've been offered this shift." : "You've been assigned this shift. Please confirm."}</p>
          <RespondButtons assignmentId={mine.id} status={mine.status} />
        </div>
      )}

      {confirmed && !cancelled && shift.status !== "in_progress" && !att?.clock_in_at && new Date(shift.starts_at).getTime() > new Date().getTime() && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4">
          <p className="text-sm text-muted-foreground">Something come up? Let your coordinator know as early as you can.</p>
          <CantAttendButton assignmentId={mine.id} />
        </div>
      )}

      {confirmed && allAlerts.length > 0 && <ParticipantAlerts alerts={allAlerts} className="mb-6" />}

      {confirmed && !cancelled && shift.status !== "draft" && (
        <div className="mb-6">
          <AttendancePanel
            shiftId={shift.id}
            assignmentId={mine.id}
            startsAt={shift.starts_at}
            endsAt={shift.ends_at}
            timezone={timezone}
            attendance={(attendance ?? null) as MyAttendance}
            locationEnabled={Boolean(org?.attendance_location_enabled)}
          />
        </div>
      )}

      {confirmed && !cancelled && (checklistOpen || checklists.length > 0) && (
        <div className="mb-6 rounded-xl border bg-card p-4">
          <ChecklistPanel
            shiftId={shift.id}
            checklists={checklists}
            canStart={checklistOpen}
            readOnly={!checklistOpen}
            path={`/my-shifts/${shift.id}`}
            required={supportType?.requires_checklist}
          />
        </div>
      )}

      {notesOpen &&
        people.map((p) => {
          const n = ((myNotes ?? []) as (NonNullable<EditorNote> & { participant_id: string })[]).find((x) => x.participant_id === p.id) ?? null;
          return (
            <div key={`note-${p.id}`} className="mb-6 rounded-xl border bg-card p-4">
              <ProgressNoteEditor
                assignmentId={mine.id}
                participantId={p.id}
                participantName={fullName(p)}
                sections={sections}
                note={n}
                path={`/my-shifts/${shift.id}`}
                assistant={settings.aiEnabled ? { available: assistantStatus.available, reason: assistantStatus.available ? "" : assistantStatus.reason } : null}
              />
            </div>
          );
        })}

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
                <div>
                  {shift.location_name ?? "Location not set"}
                  {location && <span className="text-muted-foreground"> · {location.name}</span>}
                </div>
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
            <div className="flex gap-3">
              <Phone className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div>
                <div>Contact: {contact?.full_name || "your coordinator"}</div>
                {contactPhone && (
                  <a href={`tel:${contactPhone}`} className="text-primary hover:underline">
                    {contactPhone}
                  </a>
                )}
              </div>
            </div>
            {shift.description && <p className="whitespace-pre-wrap text-muted-foreground">{shift.description}</p>}
            {supportType?.worker_instructions && (
              <div className="flex gap-3">
                <ClipboardList className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <Section title={`${supportType.name} — standard instructions`}>{supportType.worker_instructions}</Section>
              </div>
            )}
          </CardContent>
        </Card>

        {people.map((p) => {
          const i = ((info ?? []) as Info[]).find((x) => x.participant_id === p.id);
          const pGoals = ((goals ?? []) as { participant_id: string; id: string; goal: string; details: string | null }[]).filter((g) => g.participant_id === p.id);
          const cs = ((contacts ?? []) as { participant_id: string; full_name: string; relationship: string | null; phone: string | null }[]).filter((c) => c.participant_id === p.id);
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
                    {(
                      [
                        ["Important", i.important_support_info],
                        ["Instructions", i.worker_instructions],
                        ["Support needs", i.support_requirements],
                        ["Communication", i.communication_preferences],
                        ["Preferences", i.support_preferences],
                        ["Risks and management", i.risk_information],
                      ] as const
                    ).map(([h, v]) => (v ? <Section key={h} title={h}>{v}</Section> : null))}
                  </div>
                ) : (
                  <p className="flex items-center gap-2 text-muted-foreground">
                    <Lock className="size-4" aria-hidden />
                    {confirmed ? "No support information recorded." : "Support information is shown once you accept the shift."}
                  </p>
                )}
                {confirmed && pGoals.length > 0 && (
                  <div className="grid gap-1">
                    <div className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
                      <Target className="size-3.5" aria-hidden /> Goals
                    </div>
                    <ul className="grid list-disc gap-1 pl-5">
                      {pGoals.map((g) => (
                        <li key={g.id}>
                          {g.goal}
                          {g.details && <span className="block text-muted-foreground">{g.details}</span>}
                        </li>
                      ))}
                    </ul>
                  </div>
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
