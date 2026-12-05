import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import type { Batch } from "@/lib/migration/status";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { DocumentReview, type DocRow } from "./document-review";
import { DocumentUploader } from "./document-uploader";
import { ApproveImport, CancelImport, RollbackImport } from "./review-actions";
import { StepRunner } from "./step-runner";

const PAGE = 100;
const VIEWS = {
  attention: { label: "Need you", statuses: ["invalid", "duplicate", "failed", "kept"] },
  ready: { label: "Ready", statuses: ["valid", "imported"] },
  skipped: { label: "Not imported", statuses: ["skipped", "rolled_back"] },
  all: { label: "All", statuses: ["pending", "valid", "invalid", "duplicate", "imported", "skipped", "failed", "rolled_back", "kept"] },
} as const;
type View = keyof typeof VIEWS;

function Stat({ label, value, tone }: { label: string; value: number; tone?: "bad" | "good" }) {
  return (
    <div className="rounded-md border p-3">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={`text-2xl font-semibold tabular-nums ${tone === "bad" ? "text-destructive" : tone === "good" ? "text-success" : ""}`}>{value.toLocaleString("en-AU")}</p>
    </div>
  );
}

export async function DocumentBatch({ b, organisationId, timezone, view, page }: { b: Batch; organisationId: string; timezone: string; view: string; page: number }) {
  const v: View = view in VIEWS ? (view as View) : b.status === "ready" ? "attention" : "all";
  const supabase = await createClient();
  const when = (x: string | null) => (x ? new Date(x).toLocaleString("en-AU", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }) : "—");
  const editable = b.status === "ready";

  const counts = async (statuses: readonly string[], extra?: (q: ReturnType<typeof base>) => ReturnType<typeof base>) => {
    let q = base().in("status", statuses as string[]);
    if (extra) q = extra(q);
    return (await q).count ?? 0;
  };
  const base = () => supabase.from("migration_rows").select("row_number", { count: "exact", head: true }).eq("batch_id", b.id);
  const [attention, ready, toUpload, skipped, { data, count }, { data: employees }, { data: categories }] = await Promise.all([
    counts(VIEWS.attention.statuses),
    counts(["valid"]),
    counts(["valid", "duplicate"], (q) => q.eq("decision", "import")),
    counts(["skipped"]),
    supabase
      .from("migration_rows")
      .select("row_number, raw, status, errors, warnings, mapped, duplicate_reason, decision, note", { count: "exact" })
      .eq("batch_id", b.id)
      .in("status", VIEWS[v].statuses as unknown as string[])
      .order("row_number")
      .range(page * PAGE, page * PAGE + PAGE - 1),
    editable
      ? supabase.from("employees").select("id, first_name, last_name, source_reference").eq("organisation_id", organisationId).neq("status", "inactive").order("last_name").order("first_name")
      : Promise.resolve({ data: [] }),
    editable
      ? supabase.from("document_categories").select("id, name").eq("organisation_id", organisationId).eq("active", true).order("sort_order").order("name")
      : Promise.resolve({ data: [] }),
  ]);
  const rows: DocRow[] = (data ?? []).map((r) => ({
    row_number: r.row_number,
    path: (r.raw as { path?: string } | null)?.path ?? `Row ${r.row_number} (details deleted after the retention period)`,
    size: Number((r.raw as { size?: number } | null)?.size ?? 0),
    status: r.status,
    errors: r.errors as DocRow["errors"],
    warnings: r.warnings as DocRow["warnings"],
    mapped: r.mapped as DocRow["mapped"],
    duplicate_reason: r.duplicate_reason,
    decision: r.decision as DocRow["decision"],
    note: r.note,
  }));
  const pages = Math.ceil((count ?? 0) / PAGE);
  const link = (nv: View, np = 0) => `/settings/migration/${b.id}?show=${nv}${np ? `&page=${np}` : ""}`;

  return (
    <div className="grid gap-6">
      {b.status === "ready" && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Ready to import" value={ready} tone="good" />
            <Stat label="Need you" value={attention} tone={attention ? "bad" : undefined} />
            <Stat label="Will be uploaded" value={toUpload} />
            <Stat label="Not imported" value={skipped} />
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Approve</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 text-sm">
              <p>
                {toUpload.toLocaleString("en-AU")} files will be uploaded to their employees&apos; documents as <strong>Imported – verification required</strong>. They
                don&apos;t count as approved until a reviewer checks each one. Existing documents aren&apos;t changed.
                {attention > 0 && " Files that need you aren't uploaded unless you fix them first."}
              </p>
              <div className="flex flex-wrap gap-3">
                {toUpload > 0 && <ApproveImport batchId={b.id} count={toUpload} total={toUpload} label={toUpload === 1 ? "file" : "files"} documents />}
                <CancelImport batchId={b.id} />
              </div>
            </CardContent>
          </Card>
        </>
      )}

      {b.status === "importing" && (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Upload</CardTitle>
          </CardHeader>
          <CardContent>
            <DocumentUploader batchId={b.id} organisationId={organisationId} fingerprint={b.source_fingerprint} />
          </CardContent>
        </Card>
      )}

      {b.status === "rolling_back" && (
        <Card>
          <CardContent className="pt-6">
            <StepRunner batchId={b.id} kind="rollback" total={b.imported_count} done={b.rolled_back_count + b.kept_count} label="Rolling back" />
          </CardContent>
        </Card>
      )}

      {(b.status === "imported" || b.status === "rolled_back") && b.reconciliation && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Files in archive" value={b.reconciliation.rows_in_file} />
            <Stat label="Imported" value={b.imported_count} tone="good" />
            <Stat label="Not imported" value={b.skipped_count} />
            <Stat label="Failed" value={b.failed_count} tone={b.failed_count ? "bad" : undefined} />
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Reconciliation</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 text-sm">
              {b.reconciliation.records_found === b.reconciliation.imported ? (
                <p>
                  {b.reconciliation.records_found} documents carry this import&apos;s ID, matching the {b.reconciliation.imported} files imported. Every file in the archive is
                  accounted for: {b.reconciliation.imported} imported + {b.reconciliation.skipped} not imported + {b.reconciliation.failed} failed ={" "}
                  {b.reconciliation.imported + b.reconciliation.skipped + b.reconciliation.failed} of {b.reconciliation.rows_in_file}.
                </p>
              ) : b.status === "imported" ? (
                <Alert variant="destructive">
                  <AlertDescription>
                    {b.reconciliation.records_found} documents carry this import&apos;s ID but {b.reconciliation.imported} files were imported.
                  </AlertDescription>
                </Alert>
              ) : null}
              <p className="text-muted-foreground">Imported {when(b.imported_at)}. Reviewers verify each document from the employee&apos;s documents or Document expiry.</p>
              <Button asChild variant="outline" className="min-h-11 justify-self-start sm:min-h-9">
                <Link href="/documents?status=review">Documents awaiting verification</Link>
              </Button>
              {b.status === "imported" && b.imported_count > 0 && <RollbackImport batchId={b.id} total={b.imported_count} label="Documents" />}
              {b.status === "rolled_back" && (
                <p>
                  Rolled back {when(b.rolled_back_at)}: {b.rolled_back_count} removed with their files, {b.kept_count} kept because they were verified or changed. Reason:{" "}
                  {b.rollback_reason}
                </p>
              )}
            </CardContent>
          </Card>
        </>
      )}

      {b.status !== "cancelled" && (
        <Card>
          <CardHeader className="gap-3">
            <CardTitle className="text-base">Files</CardTitle>
            <nav aria-label="Filter files" className="flex flex-wrap gap-2">
              {(Object.keys(VIEWS) as View[]).map((k) => (
                <Button key={k} asChild size="sm" variant={k === v ? "default" : "outline"} className="min-h-11 sm:min-h-8">
                  <Link href={link(k)} aria-current={k === v ? "page" : undefined}>
                    {VIEWS[k].label}
                  </Link>
                </Button>
              ))}
            </nav>
          </CardHeader>
          <CardContent className="grid gap-3">
            {rows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No files here.</p>
            ) : (
              <DocumentReview
                batchId={b.id}
                rows={rows}
                employees={(employees ?? []).map((e) => ({ id: e.id, name: `${e.last_name}, ${e.first_name}${e.source_reference ? ` (${e.source_reference})` : ""}` }))}
                categories={(categories ?? []) as { id: string; name: string }[]}
                editable={editable}
              />
            )}
            {pages > 1 && (
              <nav aria-label="Pages" className="flex flex-wrap items-center gap-2 text-sm">
                {page > 0 && (
                  <Button asChild size="sm" variant="outline" className="min-h-11 sm:min-h-8">
                    <Link href={link(v, page - 1)}>Previous</Link>
                  </Button>
                )}
                <span>
                  Page {page + 1} of {pages}
                </span>
                {page + 1 < pages && (
                  <Button asChild size="sm" variant="outline" className="min-h-11 sm:min-h-8">
                    <Link href={link(v, page + 1)}>Next</Link>
                  </Button>
                )}
              </nav>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
