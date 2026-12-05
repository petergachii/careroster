"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { FIELDS, type MigrationEntity } from "@/lib/migration/fields";
import { CONFIRM_BELOW, METHOD_LABELS, missingRequired, suggestMapping, toTemplate, unmappedColumns, type Mapping } from "@/lib/migration/mapping";
import { saveMapping, saveTemplate } from "../actions";
import { StepRunner } from "./step-runner";

type Template = { id: string; name: string; mapping: Record<string, string> };

export function MappingEditor({
  batchId,
  entity,
  header,
  samples,
  rowCount,
  templates,
  saved,
  savedOptions,
}: {
  batchId: string;
  entity: MigrationEntity;
  header: string[];
  samples: string[][];
  rowCount: number;
  templates: Template[];
  saved: Mapping | null;
  savedOptions: { unmapped_acknowledged?: boolean; match_names?: boolean };
}) {
  const [mapping, setMapping] = useState<Mapping>(() => (saved && Object.keys(saved).length ? saved : suggestMapping(entity, header, samples)));
  const [acknowledged, setAcknowledged] = useState(Boolean(savedOptions.unmapped_acknowledged));
  const [matchNames, setMatchNames] = useState(savedOptions.match_names ?? true);
  const [templateName, setTemplateName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);

  const fields = FIELDS[entity];
  const unmapped = useMemo(() => unmappedColumns(header, mapping), [header, mapping]);
  const missing = missingRequired(entity, mapping);
  const unconfirmed = fields.filter((f) => mapping[f.field] && !mapping[f.field].confirmed && mapping[f.field].confidence < CONFIRM_BELOW);
  const sample = (col: number) =>
    samples
      .map((r) => r[col] ?? "")
      .filter((v) => v.trim())
      .slice(0, 2)
      .join(" · ");

  function choose(field: string, value: string) {
    setMapping((m) => {
      const next = { ...m };
      if (value === "") delete next[field];
      else {
        const column = Number(value);
        // A column fills one field: take it away from wherever it was.
        for (const [k, v] of Object.entries(next)) if (v.column === column) delete next[k];
        next[field] = { column, method: "manual", confidence: 1, confirmed: true };
      }
      return next;
    });
    setAcknowledged(false);
  }

  function applyTemplate(id: string) {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    setMapping(suggestMapping(entity, header, samples, t.mapping));
    setAcknowledged(false);
    toast.success(`Applied "${t.name}". Check the columns below.`);
  }

  async function submit() {
    setError(null);
    setSaving(true);
    const r = await saveMapping(batchId, mapping, { unmapped_acknowledged: acknowledged, match_names: matchNames });
    setSaving(false);
    if (!r.ok) return setError(r.error ?? "Couldn't save the mapping.");
    setChecking(true);
  }

  async function storeTemplate() {
    const r = await saveTemplate(entity, templateName, toTemplate(header, mapping));
    if (r.ok) {
      toast.success(r.message ?? "Template saved");
      setTemplateName("");
    } else toast.error(r.error ?? "Couldn't save the template");
  }

  if (checking) return <StepRunner batchId={batchId} kind="validate" total={rowCount} label="Checking rows" />;

  const canContinue = !missing.length && !unconfirmed.length && (unmapped.length === 0 || acknowledged);
  return (
    <div className="grid gap-6">
      {templates.length > 0 && (
        <div className="grid max-w-md gap-2">
          <Label htmlFor="template">Start from a saved template</Label>
          <NativeSelect id="template" defaultValue="" onChange={(e) => applyTemplate(e.target.value)}>
            <option value="">Choose a template…</option>
            {templates.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </NativeSelect>
        </div>
      )}

      <div className="grid gap-1">
        <h2 className="text-base font-semibold">Match each field to a column</h2>
        <p className="text-sm text-muted-foreground">
          Suggestions show how they were made. Anything marked <strong>Check this</strong> must be confirmed before continuing. Values are cleaned and checked on the next step; nothing is created yet.
        </p>
      </div>

      <div className="grid gap-3">
        {fields.map((f) => {
          const m = mapping[f.field];
          const needsConfirm = m && m.confidence < CONFIRM_BELOW;
          return (
            <div key={f.field} className="grid gap-2 rounded-md border p-3 sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] sm:items-start">
              <div className="grid gap-0.5">
                <Label htmlFor={`f-${f.field}`}>
                  {f.label}
                  {f.required && (
                    <span className="text-destructive" aria-hidden>
                      *
                    </span>
                  )}
                  {f.required && <span className="sr-only"> (required)</span>}
                </Label>
                {f.help && <p className="text-xs text-muted-foreground">{f.help}</p>}
              </div>
              <div className="grid gap-2">
                <NativeSelect id={`f-${f.field}`} value={m ? String(m.column) : ""} onChange={(e) => choose(f.field, e.target.value)}>
                  <option value="">Don&apos;t import</option>
                  {header.map((h, i) => (
                    <option key={i} value={i}>
                      {h}
                    </option>
                  ))}
                </NativeSelect>
                {m && (
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <Badge variant={m.confidence >= CONFIRM_BELOW ? "secondary" : "outline"}>
                      {METHOD_LABELS[m.method]} · {Math.round(m.confidence * 100)}%
                    </Badge>
                    {sample(m.column) && <span className="truncate text-muted-foreground">e.g. {sample(m.column)}</span>}
                    {needsConfirm && (
                      <label className="flex min-h-11 items-center gap-2 font-medium sm:min-h-0">
                        <input
                          type="checkbox"
                          checked={m.confirmed}
                          onChange={(e) => setMapping((x) => ({ ...x, [f.field]: { ...m, confirmed: e.target.checked } }))}
                        />
                        {m.confirmed ? "Confirmed" : "Check this: is it the right column?"}
                      </label>
                    )}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div className="grid gap-2 rounded-md border p-3">
        <h3 className="text-sm font-semibold">Columns that won&apos;t be imported ({unmapped.length})</h3>
        {unmapped.length === 0 ? (
          <p className="text-sm text-muted-foreground">Every column is used.</p>
        ) : (
          <>
            <ul className="grid gap-1 text-sm">
              {unmapped.map((i) => (
                <li key={i}>
                  <span className="font-medium">{header[i]}</span>
                  {sample(i) && <span className="text-muted-foreground"> · e.g. {sample(i)}</span>}
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              These values stay with this import for 30 days after it finishes (visible only to people who can import), then they&apos;re deleted. They aren&apos;t added to any record.
            </p>
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
              <input type="checkbox" checked={acknowledged} onChange={(e) => setAcknowledged(e.target.checked)} />
              I&apos;ve checked these columns and they shouldn&apos;t be imported
            </label>
          </>
        )}
      </div>

      <label className="flex min-h-11 items-center gap-2 text-sm">
        <input type="checkbox" checked={matchNames} onChange={(e) => setMatchNames(e.target.checked)} />
        Also flag people with the same name{entity === "participants" ? " and date of birth" : ""} as possible duplicates
      </label>

      {(missing.length > 0 || unconfirmed.length > 0) && (
        <Alert>
          <AlertDescription>
            {missing.length > 0 && <>Choose a column for: {missing.join(", ")}. </>}
            {unconfirmed.length > 0 && <>Confirm or change: {unconfirmed.map((f) => f.label).join(", ")}.</>}
          </AlertDescription>
        </Alert>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <Button className="min-h-11 sm:min-h-9" onClick={submit} disabled={!canContinue || saving}>
          Check {rowCount.toLocaleString("en-AU")} rows
        </Button>
        <div className="flex flex-wrap items-end gap-2">
          <div className="grid gap-1">
            <Label htmlFor="template-name" className="text-xs">
              Save these columns as a template
            </Label>
            <Input id="template-name" value={templateName} onChange={(e) => setTemplateName(e.target.value)} maxLength={80} placeholder="e.g. Old HR system export" className="w-64" />
          </div>
          <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={storeTemplate} disabled={templateName.trim().length < 2 || !Object.keys(mapping).length}>
            Save template
          </Button>
        </div>
      </div>
    </div>
  );
}
