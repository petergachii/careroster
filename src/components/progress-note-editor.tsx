"use client";

import { useMemo, useState, useTransition } from "react";
import { FileText, Lightbulb, Lock, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/status-badge";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Textarea } from "@/components/ui/textarea";
import { checkNote } from "@/lib/notes/writing-checks";
import { amendNote, saveNoteDraft, submitNote } from "@/app/(app)/notes/actions";

export type EditorSection = { code: string; label: string; guidance: string | null; required: boolean };
export type EditorNote = {
  id: string;
  status: "draft" | "submitted" | "returned" | "approved";
  content: Record<string, string>;
  version: number;
  review_comment: string | null;
} | null;

const STATUS_TEXT = { draft: "Draft", submitted: "Submitted", returned: "Returned for clarification", approved: "Approved" } as const;
const STATUS_TONE = { draft: "neutral", submitted: "info", returned: "warning", approved: "success" } as const;

export function ProgressNoteEditor({
  assignmentId,
  participantId,
  participantName,
  sections,
  note,
  path,
  assistant,
  canEdit = true,
}: {
  assignmentId: string;
  participantId: string;
  participantName: string;
  sections: EditorSection[];
  note: EditorNote;
  path: string;
  /** null = the organisation has the assistant switched off (nothing shown). */
  assistant: { available: boolean; reason: string } | null;
  canEdit?: boolean;
}) {
  const submitted = note?.status === "submitted" || note?.status === "approved";
  const [content, setContent] = useState<Record<string, string>>(note?.content ?? {});
  const [amending, setAmending] = useState(false);
  const [reason, setReason] = useState("");
  const [showOptional, setShowOptional] = useState(() => sections.some((s) => !s.required && note?.content[s.code]));
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const findings = useMemo(() => checkNote(content, sections), [content, sections]);
  const editable = canEdit && (!submitted || amending);
  const shown = sections.filter((s) => s.required || showOptional || content[s.code]);
  const run = (fn: () => Promise<{ error?: string; message?: string }>, after?: () => void) =>
    start(async () => {
      setError(undefined);
      const r = await fn();
      if (r.error) {
        setError(r.error);
        return;
      }
      toast.success(r.message);
      after?.();
    });

  return (
    <section aria-label={`Progress note for ${participantName}`} className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-semibold">
          <FileText className="size-4 text-primary" aria-hidden /> Progress note — {participantName}
        </h3>
        <StatusBadge tone={note ? STATUS_TONE[note.status] : "neutral"}>{note ? STATUS_TEXT[note.status] : "Not started"}</StatusBadge>
      </div>

      {note?.status === "returned" && note.review_comment && (
        <Alert>
          <AlertTitle>Your coordinator asked</AlertTitle>
          <AlertDescription>{note.review_comment}</AlertDescription>
        </Alert>
      )}

      {!editable ? (
        <dl className="grid gap-3 text-sm">
          {sections
            .filter((s) => note?.content[s.code])
            .map((s) => (
              <div key={s.code}>
                <dt className="font-medium">{s.label}</dt>
                <dd className="mt-0.5 whitespace-pre-wrap text-muted-foreground">{note!.content[s.code]}</dd>
              </div>
            ))}
          {note && note.version > 1 && <p className="text-xs text-muted-foreground">Amended (version {note.version}). Earlier versions are kept.</p>}
        </dl>
      ) : (
        <div className="grid gap-4">
          {shown.map((s) => (
            <FormField key={s.code} id={`note-${participantId}-${s.code}`} label={s.label} required={s.required} hint={s.guidance ?? undefined}>
              <Textarea
                rows={s.required ? 4 : 3}
                maxLength={4000}
                value={content[s.code] ?? ""}
                onChange={(e) => setContent((c) => ({ ...c, [s.code]: e.target.value }))}
              />
            </FormField>
          ))}
          {!showOptional && sections.some((s) => !s.required) && (
            <Button type="button" variant="ghost" size="sm" className="justify-self-start" onClick={() => setShowOptional(true)}>
              Show all sections ({sections.length})
            </Button>
          )}

          {findings.length > 0 && (
            <div className="grid gap-1 rounded-lg border border-dashed p-3 text-sm">
              <div className="flex flex-wrap items-center gap-x-2 font-medium">
                <Lightbulb className="size-4 text-amber-600" aria-hidden /> Writing checks
                <span className="font-normal text-muted-foreground">(automatic word checks — not AI)</span>
              </div>
              <ul className="list-disc pl-5 text-muted-foreground">
                {findings.map((f, i) => (
                  <li key={i}>{f.message}</li>
                ))}
              </ul>
            </div>
          )}

          {assistant && (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-muted/40 p-3 text-sm">
              <Button type="button" variant="outline" size="sm" disabled={!assistant.available}>
                <Sparkles /> Writing assistant
              </Button>
              <span className="text-muted-foreground">{assistant.available ? "Suggestions appear beside your text; nothing changes unless you accept it." : assistant.reason}</span>
            </div>
          )}

          {amending && (
            <FormField id={`amend-${participantId}`} label="Reason for the amendment" required hint="The original text is kept and your coordinator is told.">
              <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
            </FormField>
          )}
        </div>
      )}

      {error && <p className="text-sm text-destructive">{error}</p>}

      {canEdit && (
        <div className="flex flex-wrap gap-2">
          {!submitted && (
            <>
              <Button variant="outline" disabled={pending} onClick={() => run(() => saveNoteDraft({ assignmentId, participantId, content, path }))}>
                Save draft
              </Button>
              <Button disabled={pending || findings.some((f) => f.kind === "missing")} onClick={() => run(() => submitNote({ assignmentId, participantId, content, path }))}>
                Submit note
              </Button>
            </>
          )}
          {submitted && !amending && (
            <Button variant="outline" onClick={() => setAmending(true)}>
              <Lock /> Add an amendment
            </Button>
          )}
          {submitted && amending && (
            <>
              <Button
                disabled={pending || reason.trim().length < 5}
                onClick={() =>
                  run(
                    () => amendNote({ noteId: note!.id, content, reason, path }),
                    () => {
                      setAmending(false);
                      setReason("");
                    },
                  )
                }
              >
                Save amendment
              </Button>
              <Button
                variant="ghost"
                onClick={() => {
                  setAmending(false);
                  setContent(note!.content);
                }}
              >
                Cancel
              </Button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
