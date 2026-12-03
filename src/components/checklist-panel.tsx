"use client";

import { useState, useTransition } from "react";
import { Check, ClipboardCheck } from "lucide-react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/lib/utils";
import { saveChecklistItem, startChecklists } from "@/app/(app)/my-shifts/checklist-actions";

export type ChecklistItem = {
  id: string;
  label: string;
  guidance: string | null;
  requiresExplanation: boolean;
  requiredCredential: string | null;
  response: { status: string; explanation: string | null; observation: string | null; by: string | null; at: string | null } | null;
};
export type Checklist = { id: string; name: string; items: ChecklistItem[] };

export const CHECKLIST_STATUSES = [
  ["completed", "Completed"],
  ["not_completed", "Not completed"],
  ["not_applicable", "Not applicable"],
  ["participant_declined", "Participant declined"],
  ["unable_to_complete", "Unable to complete"],
] as const;
const NEEDS_EXPLANATION = new Set(["not_completed", "participant_declined", "unable_to_complete"]);
const TONE: Record<string, "success" | "warning" | "neutral" | "danger"> = {
  completed: "success",
  not_applicable: "neutral",
  not_completed: "danger",
  participant_declined: "warning",
  unable_to_complete: "warning",
};

function ItemEditor({ item, path, readOnly }: { item: ChecklistItem; path: string; readOnly: boolean }) {
  const [status, setStatus] = useState(item.response?.status ?? "");
  const [explanation, setExplanation] = useState(item.response?.explanation ?? "");
  const [observation, setObservation] = useState(item.response?.observation ?? "");
  const [error, setError] = useState<string>();
  const [pending, start] = useTransition();
  const saved = item.response;
  const dirty = status !== (saved?.status ?? "") || explanation !== (saved?.explanation ?? "") || observation !== (saved?.observation ?? "");
  const needs = item.requiresExplanation && NEEDS_EXPLANATION.has(status);
  const label = CHECKLIST_STATUSES.find(([v]) => v === saved?.status)?.[1];

  if (readOnly) {
    return (
      <li className="grid gap-1 border-b pb-3 text-sm last:border-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium">{item.label}</span>
          {saved ? <StatusBadge tone={TONE[saved.status]}>{label}</StatusBadge> : <StatusBadge tone="neutral">Not answered</StatusBadge>}
        </div>
        {saved?.explanation && <p>Why: {saved.explanation}</p>}
        {saved?.observation && <p className="text-muted-foreground">Observation: {saved.observation}</p>}
        {saved?.by && (
          <p className="text-xs text-muted-foreground">
            {saved.by}
            {saved.at && `, ${saved.at}`}
          </p>
        )}
      </li>
    );
  }

  return (
    <li className="grid gap-2 border-b pb-4 text-sm last:border-0">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <span className="font-medium">{item.label}</span>
        {saved && !dirty && (
          <span className="flex items-center gap-1 text-xs text-muted-foreground">
            <Check className="size-3.5" aria-hidden /> Saved
          </span>
        )}
      </div>
      {item.guidance && <p className="text-muted-foreground">{item.guidance}</p>}
      {item.requiredCredential && <p className="text-xs text-muted-foreground">Only workers with a current credential for this may mark it completed.</p>}
      <div role="radiogroup" aria-label={`Answer for ${item.label}`} className="flex flex-wrap gap-1.5">
        {CHECKLIST_STATUSES.map(([v, l]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={status === v}
            onClick={() => setStatus(v)}
            className={cn(
              "min-h-9 rounded-md border px-3 text-sm transition-colors",
              status === v ? "border-primary bg-primary text-primary-foreground" : "bg-background hover:bg-muted",
            )}
          >
            {l}
          </button>
        ))}
      </div>
      {(needs || explanation) && (
        <Textarea
          rows={2}
          aria-label={`Why, for ${item.label}`}
          placeholder={needs ? "Explain why (required)" : "Explanation"}
          value={explanation}
          onChange={(e) => setExplanation(e.target.value)}
        />
      )}
      <Textarea rows={2} aria-label={`Observation for ${item.label}`} placeholder="Observation (optional) — what you saw, not what you think" value={observation} onChange={(e) => setObservation(e.target.value)} />
      {error && <p className="text-sm text-destructive">{error}</p>}
      {dirty && status && (
        <Button
          size="sm"
          className="justify-self-start"
          disabled={pending || (needs && explanation.trim().length < 3)}
          onClick={() =>
            start(async () => {
              setError(undefined);
              const r = await saveChecklistItem({ itemId: item.id, status, explanation, observation, path });
              if (r.error) setError(r.error);
            })
          }
        >
          Save
        </Button>
      )}
    </li>
  );
}

export function ChecklistPanel({
  shiftId,
  checklists,
  canStart,
  readOnly,
  path,
  required,
}: {
  shiftId: string;
  checklists: Checklist[];
  canStart: boolean;
  readOnly: boolean;
  path: string;
  required?: boolean;
}) {
  const [pending, start] = useTransition();
  const total = checklists.reduce((n, c) => n + c.items.length, 0);
  const answered = checklists.reduce((n, c) => n + c.items.filter((i) => i.response).length, 0);

  return (
    <section aria-labelledby={`checklist-${shiftId}`} className="grid gap-4">
      <h2 id={`checklist-${shiftId}`} className="flex flex-wrap items-center gap-2 font-semibold">
        <ClipboardCheck className="size-4 text-primary" aria-hidden /> Checklist
        {total > 0 && (
          <span className="text-sm font-normal text-muted-foreground">
            {answered} of {total} answered
          </span>
        )}
        {required && total === 0 && <StatusBadge tone="warning">Required for this support type</StatusBadge>}
      </h2>
      {checklists.length === 0 ? (
        canStart ? (
          <div className="grid gap-2">
            <p className="text-sm text-muted-foreground">Load the checklist for this shift when you&apos;re ready to start.</p>
            <Button
              variant="outline"
              className="justify-self-start"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await startChecklists(shiftId, path);
                  if (r.error) toast.error(r.error);
                  else toast.message(r.message ?? "");
                })
              }
            >
              <ClipboardCheck /> Start checklist
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No checklist has been started for this shift.</p>
        )
      ) : (
        checklists.map((c) => (
          <div key={c.id} className="grid gap-3">
            {checklists.length > 1 && <h3 className="text-sm font-semibold">{c.name}</h3>}
            <ul className="grid gap-3">
              {c.items.map((i) => (
                <ItemEditor key={i.id} item={i} path={path} readOnly={readOnly} />
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}
