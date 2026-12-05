"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { setDocumentRow, setDocumentRows } from "../document-actions";

export type DocRow = {
  row_number: number;
  path: string;
  size: number;
  status: string;
  errors: { field: string; message: string }[];
  warnings: { field: string; message: string }[];
  mapped: { employee_id?: string; category_id?: string; issued_on?: string; expires_on?: string; reference_number?: string; employee_method?: string; category_method?: string } | null;
  duplicate_reason: string | null;
  decision: "import" | "skip";
  note: string | null;
};
type Option = { id: string; name: string };

const TONE: Record<string, "success" | "warning" | "danger" | "neutral" | "info"> = {
  valid: "success",
  invalid: "warning",
  duplicate: "info",
  skipped: "neutral",
  imported: "success",
  failed: "danger",
  rolled_back: "neutral",
  kept: "info",
};
const LABEL: Record<string, string> = {
  valid: "Ready",
  invalid: "Needs you",
  duplicate: "Possible duplicate",
  skipped: "Not imported",
  imported: "Imported",
  failed: "Failed",
  rolled_back: "Removed by rollback",
  kept: "Kept",
};

function RowEditor({ batchId, r, employees, categories, editable, selected, onSelect }: {
  batchId: string;
  r: DocRow;
  employees: Option[];
  categories: Option[];
  editable: boolean;
  selected: boolean;
  onSelect: (v: boolean) => void;
}) {
  const [pending, start] = useTransition();
  const save = (change: Parameters<typeof setDocumentRow>[2]) =>
    start(async () => {
      const res = await setDocumentRow(batchId, r.row_number, change);
      if (!res.ok) toast.error(res.error ?? "Couldn't change the file");
    });
  const canEdit = editable && ["valid", "invalid", "duplicate"].includes(r.status);
  const needsConfirm = r.errors.some((e) => e.message.startsWith("Check the suggested"));
  const id = `r${r.row_number}`;
  return (
    <li className="grid gap-2 rounded-md border p-3 text-sm" aria-busy={pending || undefined}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2">
          {canEdit && (
            <input type="checkbox" className="mt-1 size-4" checked={selected} onChange={(e) => onSelect(e.target.checked)} aria-label={`Select ${r.path}`} />
          )}
          <span className="font-medium break-all">{r.path}</span>
        </div>
        <StatusBadge tone={TONE[r.status] ?? "neutral"}>{LABEL[r.status] ?? r.status}</StatusBadge>
      </div>
      {(r.errors.length > 0 || r.note || r.duplicate_reason || r.warnings.length > 0) && (
        <ul className="grid gap-0.5">
          {r.errors.map((e, i) => (
            <li key={i} className="text-[oklch(0.45_0.12_60)]">{e.message}</li>
          ))}
          {r.duplicate_reason && <li>{r.duplicate_reason}</li>}
          {r.warnings.map((w, i) => (
            <li key={`w${i}`} className="text-muted-foreground">{w.message}</li>
          ))}
          {r.note && <li className="text-muted-foreground">{r.note}</li>}
        </ul>
      )}
      {canEdit && (
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <div className="grid gap-1">
            <Label htmlFor={`${id}-emp`} className="text-xs">
              Employee{r.mapped?.employee_method ? ` · ${r.mapped.employee_method}` : ""}
            </Label>
            <NativeSelect id={`${id}-emp`} value={r.mapped?.employee_id ?? ""} disabled={pending} onChange={(e) => save({ employee_id: e.target.value || null })}>
              <option value="">Choose…</option>
              {employees.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1">
            <Label htmlFor={`${id}-cat`} className="text-xs">
              Category{r.mapped?.category_method ? ` · ${r.mapped.category_method}` : ""}
            </Label>
            <NativeSelect id={`${id}-cat`} value={r.mapped?.category_id ?? ""} disabled={pending} onChange={(e) => save({ category_id: e.target.value || null })}>
              <option value="">Choose…</option>
              {categories.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </NativeSelect>
          </div>
          <div className="grid gap-1">
            <Label htmlFor={`${id}-iss`} className="text-xs">Issued</Label>
            <Input id={`${id}-iss`} type="date" defaultValue={r.mapped?.issued_on ?? ""} disabled={pending} onBlur={(e) => e.target.value !== (r.mapped?.issued_on ?? "") && save({ issued_on: e.target.value })} />
          </div>
          <div className="grid gap-1">
            <Label htmlFor={`${id}-exp`} className="text-xs">Expires</Label>
            <Input id={`${id}-exp`} type="date" defaultValue={r.mapped?.expires_on ?? ""} disabled={pending} onBlur={(e) => e.target.value !== (r.mapped?.expires_on ?? "") && save({ expires_on: e.target.value })} />
          </div>
        </div>
      )}
      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          {needsConfirm && (
            <Button size="sm" variant="outline" className="min-h-11 sm:min-h-8" disabled={pending} onClick={() => save({ confirm: true })}>
              The suggestions are right
            </Button>
          )}
          <label className="flex min-h-11 items-center gap-2 sm:min-h-0">
            <input type="checkbox" checked={r.decision === "import"} disabled={pending} onChange={(e) => save({ decision: e.target.checked ? "import" : "skip" })} />
            Import this file
          </label>
        </div>
      )}
    </li>
  );
}

export function DocumentReview({ batchId, rows, employees, categories, editable }: {
  batchId: string;
  rows: DocRow[];
  employees: Option[];
  categories: Option[];
  editable: boolean;
}) {
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [category, setCategory] = useState("");
  const [pending, start] = useTransition();
  const selectable = rows.filter((r) => ["valid", "invalid", "duplicate"].includes(r.status)).map((r) => r.row_number);
  const apply = (change: Parameters<typeof setDocumentRows>[2], label: string) =>
    start(async () => {
      const res = await setDocumentRows(batchId, [...selected], change);
      if (res.ok) {
        toast.success(`${label} for ${res.changed} files`);
        setSelected(new Set());
      } else toast.error(res.error ?? "Couldn't change the files");
    });
  return (
    <div className="grid gap-3">
      {editable && selectable.length > 0 && (
        <div className="flex flex-wrap items-end gap-2 rounded-md border bg-muted/40 p-3 text-sm">
          <label className="flex min-h-11 items-center gap-2 sm:min-h-0">
            <input
              type="checkbox"
              checked={selected.size > 0 && selected.size === selectable.length}
              onChange={(e) => setSelected(e.target.checked ? new Set(selectable) : new Set())}
            />
            Select all on this page ({selected.size} selected)
          </label>
          <div className="grid gap-1">
            <Label htmlFor="bulk-cat" className="text-xs">Category for the selected files</Label>
            <NativeSelect id="bulk-cat" value={category} onChange={(e) => setCategory(e.target.value)} className="w-56">
              <option value="">Choose…</option>
              {categories.map((o) => (
                <option key={o.id} value={o.id}>{o.name}</option>
              ))}
            </NativeSelect>
          </div>
          <Button size="sm" className="min-h-11 sm:min-h-8" disabled={pending || !selected.size || !category} onClick={() => apply({ category_id: category }, "Category set")}>
            Set category
          </Button>
          <Button size="sm" variant="outline" className="min-h-11 sm:min-h-8" disabled={pending || !selected.size} onClick={() => apply({ confirm: true }, "Suggestions confirmed")}>
            Confirm suggestions
          </Button>
          <Button size="sm" variant="outline" className="min-h-11 sm:min-h-8" disabled={pending || !selected.size} onClick={() => apply({ decision: "skip" }, "Left out")}>
            Don&apos;t import
          </Button>
        </div>
      )}
      <ul className="grid gap-2">
        {rows.map((r) => (
          <RowEditor
            key={`${r.row_number}-${JSON.stringify(r.mapped)}-${r.decision}`}
            batchId={batchId}
            r={r}
            employees={employees}
            categories={categories}
            editable={editable}
            selected={selected.has(r.row_number)}
            onSelect={(v) =>
              setSelected((s) => {
                const n = new Set(s);
                if (v) n.add(r.row_number);
                else n.delete(r.row_number);
                return n;
              })
            }
          />
        ))}
      </ul>
    </div>
  );
}
