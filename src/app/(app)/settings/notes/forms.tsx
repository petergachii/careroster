"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { saveNoteSection, saveNoteSettings } from "./actions";

type Section = { id: string; code: string; label: string; guidance: string | null; active: boolean; required: boolean; required_support_type_ids: string[] };

export function SectionRow({ section, supportTypes }: { section: Section; supportTypes: { id: string; name: string }[] }) {
  const [v, setV] = useState(section);
  const [pending, start] = useTransition();
  const dirty = JSON.stringify(v) !== JSON.stringify(section);
  const toggleType = (id: string) =>
    setV((s) => ({ ...s, required_support_type_ids: s.required_support_type_ids.includes(id) ? s.required_support_type_ids.filter((x) => x !== id) : [...s.required_support_type_ids, id] }));
  return (
    <details className="rounded-lg border">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-4 py-3 text-sm">
        <span className={v.active ? "font-medium" : "font-medium text-muted-foreground line-through"}>{v.label}</span>
        {v.required && <Badge>Required</Badge>}
        {!v.required && v.required_support_type_ids.length > 0 && <Badge variant="secondary">Required for {v.required_support_type_ids.length} support type(s)</Badge>}
        {!v.active && <Badge variant="outline">Hidden</Badge>}
      </summary>
      <div className="grid gap-3 border-t p-4">
        <FormField id={`sec-label-${v.id}`} label="Label">
          <Input value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} />
        </FormField>
        <FormField id={`sec-guid-${v.id}`} label="Guidance shown to workers">
          <Textarea rows={2} value={v.guidance ?? ""} onChange={(e) => setV({ ...v, guidance: e.target.value })} />
        </FormField>
        <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> Shown
          </label>
          <label className="flex items-center gap-2">
            <input type="checkbox" className="size-4" checked={v.required} onChange={(e) => setV({ ...v, required: e.target.checked })} /> Required for every note
          </label>
        </div>
        {!v.required && (
          <fieldset className="grid gap-2">
            <legend className="text-sm font-medium">Required only for these support types</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
              {supportTypes.map((t) => (
                <label key={t.id} className="flex items-center gap-2">
                  <input type="checkbox" className="size-4" checked={v.required_support_type_ids.includes(t.id)} onChange={() => toggleType(t.id)} />
                  {t.name}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <div>
          <Button
            size="sm"
            disabled={!dirty || pending}
            onClick={() =>
              start(async () => {
                const r = await saveNoteSection({ ...v, guidance: v.guidance ?? "" });
                if (r.error) toast.error(r.error);
                else toast.success(r.message);
              })
            }
          >
            Save section
          </Button>
        </div>
      </div>
    </details>
  );
}

export function NoteSettingsForm({ requireApproval, aiAssistant, aiReason }: { requireApproval: boolean; aiAssistant: boolean; aiReason: string }) {
  const [a, setA] = useState(requireApproval);
  const [ai, setAi] = useState(aiAssistant);
  const [pending, start] = useTransition();
  return (
    <div className="grid gap-4 text-sm">
      <div className="flex items-start gap-3">
        <input id="ns-approval" type="checkbox" className="mt-0.5 size-4" checked={a} onChange={(e) => setA(e.target.checked)} aria-describedby="ns-approval-help" />
        <div>
          <label htmlFor="ns-approval" className="font-medium">
            Notes need coordinator approval
          </label>
          <p id="ns-approval-help" className="text-muted-foreground">
            When off, a submitted note counts as complete; coordinators can still return it with a question.
          </p>
        </div>
      </div>
      <div className="flex items-start gap-3">
        <input id="ns-ai" type="checkbox" className="mt-0.5 size-4" checked={ai} onChange={(e) => setAi(e.target.checked)} aria-describedby="ns-ai-help" />
        <div>
          <label htmlFor="ns-ai" className="font-medium">
            Show the writing assistant to workers
          </label>
          <p id="ns-ai-help" className="text-muted-foreground">
            {aiReason} Turning this on only shows where the assistant will appear. When a provider is approved, names, NDIS numbers and contact details will be
            removed before any text is sent, suggestions will never add facts, and workers will review every change.
          </p>
        </div>
      </div>
      <div>
        <Button
          disabled={pending || (a === requireApproval && ai === aiAssistant)}
          onClick={() =>
            start(async () => {
              const r = await saveNoteSettings({ requireApproval: a, aiAssistant: ai });
              if (r.error) toast.error(r.error);
              else toast.success(r.message);
            })
          }
        >
          Save settings
        </Button>
      </div>
    </div>
  );
}
