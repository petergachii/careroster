import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { noteSections, noteSettings } from "@/lib/notes/data";
import { getNoteAssistant } from "@/lib/ai/note-assistant";
import { PageHeader } from "@/components/page-header";
import { ProgressNoteEditor, type EditorNote } from "@/components/progress-note-editor";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { ReviewPanel } from "./review-panel";

export const metadata: Metadata = { title: "Progress note" };

const ACTION = { submitted: "Submitted", resubmitted: "Resubmitted", returned: "Returned for clarification", approved: "Approved", amended: "Amended" } as const;

export default async function NotePage({ params }: PageProps<"/notes/[id]">) {
  const { id } = await params;
  const session = await requireOrgSession();
  const { organisationId, timezone } = session.active;
  const manager = can(session.active, "notes.review");
  const supabase = await createClient();
  const { data: n } = await supabase
    .from("progress_notes")
    .select("id, status, content, version, review_comment, assignment_id, participant_id, shift_id, employee_id, submitted_at, shifts(title, starts_at, support_type_id), participants(first_name, last_name, preferred_name), employees(first_name, last_name, user_id)")
    .eq("id", id)
    .eq("organisation_id", organisationId)
    .maybeSingle();
  if (!n) notFound();
  type One<T> = T | T[] | null;
  const first = <T,>(v: One<T>) => (Array.isArray(v) ? v[0] : v) ?? null;
  const shift = first(n.shifts as One<{ title: string; starts_at: string; support_type_id: string | null }>);
  const person = first(n.participants as One<{ first_name: string; last_name: string; preferred_name: string | null }>);
  const author = first(n.employees as One<{ first_name: string; last_name: string; user_id: string | null }>);
  const isAuthor = author?.user_id === session.userId;
  const participantName = person ? `${person.preferred_name || person.first_name} ${person.last_name}` : "Participant";

  const [sections, settings, { data: activity }, { data: amendments }] = await Promise.all([
    noteSections(organisationId, shift?.support_type_id ?? null),
    noteSettings(organisationId),
    supabase.from("progress_note_activity").select("id, action, comment, actor_user_id, occurred_at").eq("note_id", id).order("id"),
    supabase.from("progress_note_amendments").select("id, from_version, previous_content, new_content, reason, amended_by, amended_at").eq("note_id", id).order("id"),
  ]);
  const actorIds = [...new Set([...(activity ?? []).map((a) => a.actor_user_id), ...(amendments ?? []).map((a) => a.amended_by)].filter(Boolean) as string[])];
  const { data: people } = actorIds.length ? await supabase.from("user_profiles").select("id, full_name").in("id", actorIds) : { data: [] as { id: string; full_name: string }[] };
  const nameOf = (uid: string | null) => (uid && people?.find((p) => p.id === uid)?.full_name) || "A team member";
  const labelOf = (code: string) => sections.find((s) => s.code === code)?.label ?? code;
  const assistant = getNoteAssistant().status();

  return (
    <>
      <PageHeader
        title={`Progress note — ${participantName}`}
        description={[shift && `${shift.title}, ${formatDateTime(shift.starts_at, timezone)}`, author && `by ${author.first_name} ${author.last_name}`].filter(Boolean).join(" · ")}
        crumbs={[{ label: "Progress notes", href: "/notes" }, { label: participantName }]}
      />
      <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
        <Card>
          <CardContent>
            <ProgressNoteEditor
              assignmentId={n.assignment_id}
              participantId={n.participant_id}
              participantName={participantName}
              sections={sections}
              note={n as unknown as EditorNote}
              path={`/notes/${id}`}
              canEdit={isAuthor || (manager && (n.status === "submitted" || n.status === "approved"))}
              assistant={settings.aiEnabled ? { available: assistant.available, reason: assistant.available ? "" : assistant.reason } : null}
            />
            {manager && shift && (
              <p className="mt-4 text-sm">
                <Link className="text-primary hover:underline" href={`/roster/shifts/${n.shift_id}`}>
                  Open the shift
                </Link>
              </p>
            )}
          </CardContent>
        </Card>
        <div className="grid content-start gap-6">
          {manager && n.status === "submitted" && (
            <Card>
              <CardHeader>
                <CardTitle>Review</CardTitle>
              </CardHeader>
              <CardContent>
                <ReviewPanel noteId={id} />
                {!settings.requireApproval && <p className="mt-3 text-xs text-muted-foreground">Approval is optional in your organisation; a submitted note already counts as complete.</p>}
              </CardContent>
            </Card>
          )}
          <Card>
            <CardHeader>
              <CardTitle>History</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-4 text-sm">
              {(activity ?? []).length === 0 ? (
                <p className="text-muted-foreground">Draft — not submitted yet.</p>
              ) : (
                <ol className="grid gap-3 border-l pl-4">
                  {(activity ?? []).map((a) => (
                    <li key={a.id}>
                      <div className="font-medium">{ACTION[a.action as keyof typeof ACTION] ?? a.action}</div>
                      <div className="text-muted-foreground">
                        {formatDateTime(a.occurred_at, timezone)} · {nameOf(a.actor_user_id)}
                      </div>
                      {a.comment && <div className="text-muted-foreground">“{a.comment}”</div>}
                    </li>
                  ))}
                </ol>
              )}
              {(amendments ?? []).map((a) => (
                <details key={a.id} className="rounded-lg border p-3">
                  <summary className="cursor-pointer">
                    Version {a.from_version} → {a.from_version + 1}: {a.reason}
                  </summary>
                  <div className="mt-2 grid gap-2">
                    <p className="text-xs text-muted-foreground">
                      {nameOf(a.amended_by)}, {formatDateTime(a.amended_at, timezone)}
                    </p>
                    {[...new Set([...Object.keys(a.previous_content ?? {}), ...Object.keys(a.new_content ?? {})])]
                      .filter((k) => (a.previous_content as Record<string, string>)[k] !== (a.new_content as Record<string, string>)[k])
                      .map((k) => (
                        <div key={k}>
                          <div className="font-medium">{labelOf(k)}</div>
                          <p className="text-muted-foreground line-through">{(a.previous_content as Record<string, string>)[k] ?? "(empty)"}</p>
                          <p>{(a.new_content as Record<string, string>)[k] ?? "(removed)"}</p>
                        </div>
                      ))}
                  </div>
                </details>
              ))}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
