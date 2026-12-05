import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { DatabaseZap, FileArchive, Plus } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { ENTITY_LABELS } from "@/lib/migration/fields";
import { BATCH_STATUS_LABELS, type Batch } from "@/lib/migration/status";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { DeleteTemplate } from "./delete-template";

export const metadata: Metadata = { title: "Migration Centre" };

type ListBatch = Pick<Batch, "id" | "entity" | "source_file_name" | "status" | "row_count" | "imported_count" | "created_at">;

export default async function MigrationCentrePage() {
  const session = await requireOrgSession();
  if (!can(session.active, "data.import")) redirect("/settings");
  const { organisationId, timezone } = session.active;
  const supabase = await createClient();
  const [{ data: batches }, { data: templates }] = await Promise.all([
    supabase
      .from("migration_batches")
      .select("id, entity, source_file_name, status, row_count, imported_count, created_at")
      .eq("organisation_id", organisationId)
      .order("created_at", { ascending: false })
      .limit(100),
    supabase.from("migration_templates").select("id, entity, name, mapping, updated_at").eq("organisation_id", organisationId).order("name"),
  ]);
  const list = (batches ?? []) as ListBatch[];
  const when = (v: string) => new Date(v).toLocaleString("en-AU", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" });

  return (
    <>
      <PageHeader
        title="Migration Centre"
        description="Bring employees, participants and employee documents across from another system: spreadsheets as CSV or Excel, documents as a ZIP. Every file is checked and shown to you before anything is created, and an import can be rolled back."
        crumbs={[{ label: "Settings", href: "/settings" }, { label: "Migration Centre" }]}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link href="/settings/migration/new">
                <Plus aria-hidden /> Import a spreadsheet
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href="/settings/migration/documents">
                <FileArchive aria-hidden /> Import documents (ZIP)
              </Link>
            </Button>
          </div>
        }
      />
      {list.length === 0 ? (
        <EmptyState icon={DatabaseZap} title="No imports yet" description="Start with an export of your employees or participants, then their documents." />
      ) : (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Imports</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>File</TableHead>
                  <TableHead>Type</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Rows</TableHead>
                  <TableHead className="text-right">Imported</TableHead>
                  <TableHead>Started</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {list.map((b) => (
                  <TableRow key={b.id}>
                    <TableCell className="max-w-64 truncate">
                      <Link href={`/settings/migration/${b.id}`} className="font-medium underline underline-offset-2">
                        {b.source_file_name}
                      </Link>
                    </TableCell>
                    <TableCell>{ENTITY_LABELS[b.entity].plural}</TableCell>
                    <TableCell>
                      <Badge variant={b.status === "imported" ? "default" : "secondary"}>{BATCH_STATUS_LABELS[b.status]}</Badge>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{b.row_count.toLocaleString("en-AU")}</TableCell>
                    <TableCell className="text-right tabular-nums">{b.imported_count.toLocaleString("en-AU")}</TableCell>
                    <TableCell className="whitespace-nowrap">{when(b.created_at)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      {(templates ?? []).length > 0 && (
        <Card className="mt-6">
          <CardHeader>
            <CardTitle className="text-base">Mapping templates</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-2 text-sm">
            {(templates ?? []).map((t) => (
              <div key={t.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 last:border-0">
                <div>
                  <span className="font-medium">{t.name}</span>{" "}
                  <span className="text-muted-foreground">
                    · {ENTITY_LABELS[t.entity as "employees" | "participants"].plural} · {Object.keys(t.mapping as object).length} columns
                  </span>
                </div>
                <DeleteTemplate id={t.id} name={t.name} />
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </>
  );
}
