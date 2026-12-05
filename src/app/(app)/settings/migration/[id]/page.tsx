import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Download } from "lucide-react";
import { z } from "zod";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { ENTITY_LABELS, fieldLabel, type MigrationEntity } from "@/lib/migration/fields";
import type { Mapping } from "@/lib/migration/mapping";
import { BATCH_COLUMNS, BATCH_STATUS_LABELS, ROW_STATUS_LABELS, type Batch, type RowStatus } from "@/lib/migration/status";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { MappingEditor } from "./mapping-editor";
import { ApproveImport, CancelImport, DecisionToggle, RollbackImport } from "./review-actions";
import { StepRunner } from "./step-runner";
import { DocumentBatch } from "./document-batch";

export const metadata: Metadata = { title: "Import" };

type Issue = { field: string; message: string };
type ProblemRow = {
  row_number: number;
  status: RowStatus;
  raw: string[] | null;
  mapped: Record<string, string | null> | null;
  errors: Issue[];
  warnings: Issue[];
  duplicate_kind: "hard" | "soft" | null;
  duplicate_reason: string | null;
  duplicate_record_id: string | null;
  decision: "import" | "skip";
  created_record_id: string | null;
  note: string | null;
};

function Stat({ label, value, tone }: { label: string; value: number; tone?: "bad" | "warn" | "good" }) {
  return (
    <div className="rounded-md border p-3">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={`text-2xl font-semibold tabular-nums ${tone === "bad" ? "text-destructive" : tone === "good" ? "text-success" : ""}`}>{value.toLocaleString("en-AU")}</p>
    </div>
  );
}

export default async function ImportPage({ params, searchParams }: PageProps<"/settings/migration/[id]">) {
  const { id } = await params;
  const sp = await searchParams;
  if (!z.uuid().safeParse(id).success) notFound();
  const session = await requireOrgSession();
  if (!can(session.active, "data.import")) redirect("/settings");
  const { organisationId, timezone } = session.active;
  const supabase = await createClient();
  const { data } = await supabase.from("migration_batches").select(BATCH_COLUMNS).eq("id", id).eq("organisation_id", organisationId).maybeSingle();
  if (!data) notFound();
  const b = data as unknown as Batch;
  const when = (v: string | null) => (v ? new Date(v).toLocaleString("en-AU", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }) : "—");

  if (b.entity === "employee_documents") {
    const show = typeof sp.show === "string" ? sp.show : "";
    const page = Math.max(0, Math.min(100, Number(typeof sp.page === "string" ? sp.page : 0) || 0));
    return (
      <>
        <PageHeader
          title={b.source_file_name}
          description={`Employee documents · ${b.row_count.toLocaleString("en-AU")} files · started ${when(b.created_at)}`}
          crumbs={[{ label: "Settings", href: "/settings" }, { label: "Migration Centre", href: "/settings/migration" }, { label: b.source_file_name }]}
          actions={<Badge variant={b.status === "imported" ? "default" : "secondary"}>{BATCH_STATUS_LABELS[b.status]}</Badge>}
        />
        {b.status === "cancelled" ? (
          <p className="text-sm">This import was cancelled. No documents were added.</p>
        ) : (
          <DocumentBatch b={b} organisationId={organisationId} timezone={timezone} view={show} page={page} />
        )}
      </>
    );
  }
  const entity = b.entity as MigrationEntity;
  const labels = ENTITY_LABELS[entity];
  const recordHref = (rid: string) => `/${entity}/${rid}`;

  const needsMapping = b.status === "mapping";
  const [{ data: sampleRows }, { data: templates }, { data: problems }, { count: warningCount }] = await Promise.all([
    needsMapping || b.status === "ready"
      ? supabase.from("migration_rows").select("raw").eq("batch_id", id).order("row_number").limit(5)
      : Promise.resolve({ data: [] as { raw: string[] }[] }),
    needsMapping || b.status === "ready"
      ? supabase.from("migration_templates").select("id, name, mapping").eq("organisation_id", organisationId).eq("entity", entity).order("name")
      : Promise.resolve({ data: [] }),
    supabase
      .from("migration_rows")
      .select("row_number, status, raw, mapped, errors, warnings, duplicate_kind, duplicate_reason, duplicate_record_id, decision, created_record_id, note")
      .eq("batch_id", id)
      .in("status", ["invalid", "duplicate", "failed", "kept", "skipped"])
      .order("row_number")
      .limit(300),
    supabase.from("migration_rows").select("row_number", { count: "exact", head: true }).eq("batch_id", id).neq("warnings", "[]"),
  ]);
  const rows = (problems ?? []) as ProblemRow[];
  const name = (r: ProblemRow) => {
    const m = r.mapped;
    const fromMap = m ? [m.first_name, m.last_name].filter(Boolean).join(" ") : "";
    if (fromMap) return fromMap;
    if (r.raw && b.mapping.first_name) return [r.raw[b.mapping.first_name.column], b.mapping.last_name ? r.raw[b.mapping.last_name.column] : ""].filter(Boolean).join(" ");
    return "—";
  };
  const toImport = b.valid_count + rows.filter((r) => r.status === "duplicate" && r.decision === "import").length;
  const { data: warned } =
    (warningCount ?? 0) > 0 && b.status === "ready"
      ? await supabase.from("migration_rows").select("row_number, mapped, raw, warnings").eq("batch_id", id).neq("warnings", "[]").order("row_number").limit(50)
      : { data: [] };

  return (
    <>
      <PageHeader
        title={b.source_file_name}
        description={
          <>
            {labels.plural} · {b.row_count.toLocaleString("en-AU")} rows · uploaded {when(b.created_at)}
            {b.source_sheet ? ` · sheet "${b.source_sheet}"` : ""}
          </>
        }
        crumbs={[{ label: "Settings", href: "/settings" }, { label: "Migration Centre", href: "/settings/migration" }, { label: b.source_file_name }]}
        actions={<Badge variant={b.status === "imported" ? "default" : "secondary"}>{BATCH_STATUS_LABELS[b.status]}</Badge>}
      />

      {b.status === "uploading" && (
        <Card>
          <CardContent className="grid gap-3 pt-6">
            <p className="text-sm">The upload of this file didn&apos;t finish, so nothing can be done with it. Cancel it and upload the file again.</p>
            <CancelImport batchId={b.id} />
          </CardContent>
        </Card>
      )}

      {needsMapping && (
        <Card>
          <CardContent className="pt-6">
            <MappingEditor
              batchId={b.id}
              entity={entity}
              header={b.header}
              samples={(sampleRows ?? []).map((r) => (r.raw as string[]) ?? [])}
              rowCount={b.row_count}
              templates={(templates ?? []) as { id: string; name: string; mapping: Record<string, string> }[]}
              saved={Object.keys(b.mapping).length ? (b.mapping as Mapping) : null}
              savedOptions={b.options}
            />
            <div className="mt-6 border-t pt-4">
              <CancelImport batchId={b.id} />
            </div>
          </CardContent>
        </Card>
      )}

      {b.status === "validating" && (
        <Card>
          <CardContent className="pt-6">
            <StepRunner batchId={b.id} kind="validate" total={b.row_count} label="Checking rows" />
          </CardContent>
        </Card>
      )}

      {b.status === "importing" && (
        <Card>
          <CardContent className="pt-6">
            <StepRunner batchId={b.id} kind="import" total={b.valid_count + b.imported_count + b.failed_count} done={b.imported_count + b.failed_count} label="Importing" />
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

      {b.status === "ready" && (
        <div className="grid gap-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Ready to import" value={b.valid_count} tone="good" />
            <Stat label="Possible duplicates" value={b.duplicate_count} tone="warn" />
            <Stat label="Rows with errors" value={b.invalid_count} tone={b.invalid_count ? "bad" : undefined} />
            <Stat label="Rows with warnings" value={warningCount ?? 0} />
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Approve</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 text-sm">
              <p>
                {toImport.toLocaleString("en-AU")} {toImport === 1 ? labels.singular : labels.plural.toLowerCase()} will be created.
                {b.invalid_count > 0 && ` ${b.invalid_count.toLocaleString("en-AU")} ${b.invalid_count === 1 ? "row" : "rows"} with errors won't be imported: fix them in the file and import them separately.`}
                {b.duplicate_count > 0 && " Possible duplicates are skipped unless you tick them below; nothing is ever merged into an existing record."}
              </p>
              <div className="flex flex-wrap gap-3">
                {toImport > 0 && <ApproveImport batchId={b.id} count={toImport} total={toImport} label={toImport === 1 ? labels.singular : labels.plural.toLowerCase()} />}
                <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
                  <a href={`/settings/migration/${b.id}/rows`}>
                    <Download aria-hidden /> Download rows that won&apos;t be imported
                  </a>
                </Button>
                <CancelImport batchId={b.id} />
              </div>
            </CardContent>
          </Card>
          <details className="rounded-md border p-4">
            <summary className="cursor-pointer text-sm font-medium">Change the column mapping</summary>
            <div className="mt-4">
              <MappingEditor
                batchId={b.id}
                entity={entity}
                header={b.header}
                samples={(sampleRows ?? []).map((r) => (r.raw as string[]) ?? [])}
                rowCount={b.row_count}
                templates={(templates ?? []) as { id: string; name: string; mapping: Record<string, string> }[]}
                saved={b.mapping as Mapping}
                savedOptions={b.options}
              />
            </div>
          </details>
        </div>
      )}

      {(b.status === "imported" || b.status === "rolled_back") && b.reconciliation && (
        <div className="grid gap-6">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            <Stat label="Rows in file" value={b.reconciliation.rows_in_file} />
            <Stat label="Imported" value={b.imported_count} tone="good" />
            <Stat label="Skipped (duplicates)" value={b.skipped_count} />
            <Stat label="Not imported (errors)" value={b.invalid_count + b.failed_count} tone={b.invalid_count + b.failed_count ? "bad" : undefined} />
          </div>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Reconciliation</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-3 text-sm">
              {b.reconciliation.records_found === b.reconciliation.imported ? (
                <p>
                  Checked {when(b.reconciliation.checked_at)}: {b.reconciliation.records_found.toLocaleString("en-AU")} {labels.plural.toLowerCase()} carry this
                  import&apos;s ID, matching the {b.reconciliation.imported.toLocaleString("en-AU")} rows imported. Every row in the file is accounted for:{" "}
                  {b.reconciliation.imported} imported + {b.reconciliation.skipped} skipped + {b.reconciliation.invalid} with errors + {b.reconciliation.failed} failed ={" "}
                  {b.reconciliation.imported + b.reconciliation.skipped + b.reconciliation.invalid + b.reconciliation.failed} of {b.reconciliation.rows_in_file}.
                </p>
              ) : (
                <Alert variant="destructive">
                  <AlertDescription>
                    {b.reconciliation.records_found} records carry this import&apos;s ID but {b.reconciliation.imported} rows were imported. Check the list below.
                  </AlertDescription>
                </Alert>
              )}
              <p className="text-muted-foreground">
                Approved {when(b.approved_at)} · imported {when(b.imported_at)}
                {b.purged_at ? ` · the uploaded values were deleted ${when(b.purged_at)}` : b.retain_until ? ` · uploaded values are kept until ${when(b.retain_until)}` : ""}
              </p>
              <div className="flex flex-wrap gap-3">
                <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
                  <Link href={`/${entity}`}>View {labels.plural.toLowerCase()}</Link>
                </Button>
                {!b.purged_at && (
                  <Button asChild variant="outline" className="min-h-11 sm:min-h-9">
                    <a href={`/settings/migration/${b.id}/rows`}>
                      <Download aria-hidden /> Download rows that weren&apos;t imported
                    </a>
                  </Button>
                )}
              </div>
              {b.status === "imported" && b.imported_count > 0 && <RollbackImport batchId={b.id} total={b.imported_count} label={labels.plural} />}
              {b.status === "rolled_back" && (
                <p>
                  Rolled back {when(b.rolled_back_at)}: {b.rolled_back_count} removed, {b.kept_count} kept because they had changed or were in use. Reason: {b.rollback_reason}
                </p>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {b.status === "cancelled" && <p className="text-sm">This import was cancelled. Nothing was created and its rows were deleted.</p>}

      {rows.length > 0 && b.status !== "mapping" && b.status !== "validating" && b.status !== "cancelled" && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle className="text-base">Rows that need attention{rows.length === 300 ? " (first 300)" : ""}</CardTitle>
          </CardHeader>
          <CardContent>
            <div>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Row</TableHead>
                    <TableHead>Name</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Problem</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {rows.map((r) => (
                    <TableRow key={r.row_number}>
                      <TableCell className="tabular-nums">{r.row_number}</TableCell>
                      <TableCell>{name(r)}</TableCell>
                      <TableCell>
                        <Badge variant="outline">{ROW_STATUS_LABELS[r.status]}</Badge>
                      </TableCell>
                      <TableCell className="grid gap-1 whitespace-normal">
                        {r.errors.map((e, i) => (
                          <span key={i}>
                            <strong>{fieldLabel(entity, e.field)}:</strong> {e.message}
                          </span>
                        ))}
                        {r.duplicate_reason && (
                          <span>
                            {r.duplicate_reason}
                            {r.duplicate_record_id && (
                              <>
                                {" "}
                                <Link className="underline" href={recordHref(r.duplicate_record_id)}>
                                  (view)
                                </Link>
                              </>
                            )}
                          </span>
                        )}
                        {r.note && <span>{r.note}</span>}
                        {r.status === "duplicate" && r.duplicate_kind === "soft" && b.status === "ready" && (
                          <DecisionToggle batchId={b.id} row={r.row_number} decision={r.decision} label={labels.singular} />
                        )}
                        {r.status === "kept" && r.created_record_id && (
                          <Link className="underline" href={recordHref(r.created_record_id)}>
                            View the record
                          </Link>
                        )}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {(warned ?? []).length > 0 && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle className="text-base">Values that were adjusted ({warningCount})</CardTitle>
          </CardHeader>
          <CardContent>
            <ul className="grid gap-1 text-sm">
              {(warned ?? []).map((w) => (
                <li key={w.row_number}>
                  Row {w.row_number}: {(w.warnings as Issue[]).map((x) => `${fieldLabel(entity, x.field)}: ${x.message}`).join("; ")}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </>
  );
}
