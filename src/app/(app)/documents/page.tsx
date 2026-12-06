import type { Metadata } from "next";
import Link from "next/link";
import { FileBadge } from "lucide-react";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import {
  COMPLIANCE_LABELS,
  COMPLIANCE_TONES,
  PERIOD_FILTERS,
  STATUS_FILTERS,
  filterCompliance,
  sortCompliance,
  summariseCompliance,
  type ComplianceFilters,
  type ComplianceRow,
} from "@/lib/documents";
import { formatDate } from "@/lib/format";
import { DocumentPreview } from "@/components/document-preview/document-preview";
import { EmptyState } from "@/components/empty-state";
import { cn } from "@/lib/utils";
import { PageHeader } from "@/components/page-header";
import { SelectFilters } from "@/components/select-filters";
import { StatusBadge } from "@/components/status-badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const metadata: Metadata = { title: "Document expiry" };

const PERIOD_LABELS: Record<string, string> = { expired: "Already expired", "30": "Within 30 days", "60": "Within 60 days", "90": "Within 90 days" };
const STATUS_LABELS: Record<string, string> = {
  valid: "Valid", expiring: "Expires soon", expired: "Expired", review: "Awaiting review", rejected: "Rejected", missing: "Missing",
};
const LIMIT = 500;

const TILE_BORDER = { danger: "border-l-destructive", warning: "border-l-warning", info: "border-l-primary", success: "border-l-success" } as const;
const TILE_TEXT = { danger: "text-destructive", warning: "text-[oklch(0.45_0.12_60)]", info: "text-primary", success: "text-success" } as const;

export default async function DocumentExpiryPage({ searchParams }: PageProps<"/documents">) {
  const session = await requireOrgSession();
  if (!can(session.active, "documents.view")) redirect("/dashboard");
  const { organisationId } = session.active;
  const sp = await searchParams;
  const pick = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const filters: ComplianceFilters = {
    employee: pick("employee"), category: pick("category"), location: pick("location"), period: pick("period"), status: pick("status"),
  };

  const supabase = await createClient();
  const [{ data, error }, { data: locations }] = await Promise.all([
    supabase.rpc("document_compliance", { p_org: organisationId }),
    supabase.from("service_locations").select("id, name").eq("organisation_id", organisationId).eq("active", true).order("name"),
  ]);
  if (error) throw new Error("Couldn't load documents.");
  const all = (data ?? []) as ComplianceRow[];
  const byLocation = filterCompliance(all, { ...filters, status: undefined, period: undefined });
  const summary = summariseCompliance(byLocation);
  const rows = sortCompliance(filterCompliance(all, filters));
  const shown = rows.slice(0, LIMIT);

  const employees = [...new Map(all.map((r) => [r.employee_id, r.employee_name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const categories = [...new Map(all.map((r) => [r.category_id, r.category_name])).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const locationName = new Map((locations ?? []).map((l) => [l.id as string, l.name as string]));
  const tiles: { key: string; label: string; value: number; tone: "success" | "warning" | "danger" | "info" }[] = [
    // Most urgent first; "Valid" last.
    { key: "expired", label: "Expired", value: summary.expired, tone: "danger" },
    { key: "missing", label: "Missing required", value: summary.missing, tone: "danger" },
    { key: "expiring", label: "Expiring soon", value: summary.expiring, tone: "warning" },
    { key: "review", label: "Awaiting review", value: summary.review, tone: "info" },
    { key: "valid", label: "Valid", value: summary.valid, tone: "success" },
  ];
  const tileHref = (key: string) => {
    const next = new URLSearchParams(Object.entries(filters).filter(([, v]) => v) as [string, string][]);
    next.delete("period");
    next.set("status", key);
    return `/documents?${next.toString()}`;
  };

  return (
    <>
      <PageHeader title="Document expiry" description="Employee documents and credentials across the organisation." />
      <nav aria-label="Filter by status" className="mb-6 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map((t) => (
          <Link
            key={t.key}
            href={tileHref(t.key)}
            aria-current={filters.status === t.key ? "true" : undefined}
            className={cn(
              "flex min-h-12 items-center gap-3 rounded-lg border border-l-4 bg-card px-3 py-2 transition-colors hover:bg-muted/40 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none",
              TILE_BORDER[t.tone],
              filters.status === t.key && "ring-2 ring-primary",
            )}
          >
            <span className={cn("text-2xl font-semibold tabular-nums", t.value > 0 && TILE_TEXT[t.tone])}>{t.value}</span>
            <span className="text-sm leading-tight text-muted-foreground">{t.label}</span>
          </Link>
        ))}
      </nav>
      <SelectFilters
        filters={[
          { key: "status", label: "Status", options: [{ value: "", label: "Any status" }, ...STATUS_FILTERS.map((s) => ({ value: s, label: STATUS_LABELS[s] }))] },
          { key: "period", label: "Expiry", options: [{ value: "", label: "Any time" }, ...PERIOD_FILTERS.map((p) => ({ value: p, label: PERIOD_LABELS[p] }))] },
          { key: "category", label: "Document type", options: [{ value: "", label: "All types" }, ...categories.map(([value, label]) => ({ value, label }))] },
          { key: "location", label: "Location or house", options: [{ value: "", label: "All locations" }, ...[...locationName].map(([value, label]) => ({ value, label }))] },
          { key: "employee", label: "Employee", options: [{ value: "", label: "Everyone" }, ...employees.map(([value, label]) => ({ value, label }))] },
        ]}
      />
      {rows.length === 0 ? (
        <EmptyState icon={FileBadge} title={all.length ? "Nothing matches these filters" : "No documents yet"} description={all.length ? "Try clearing a filter." : "Documents uploaded by employees and managers appear here."} />
      ) : (
        <Card className="py-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Document</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Expiry</TableHead>
                <TableHead className="hidden md:table-cell">Locations</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((r) => (
                <TableRow key={`${r.employee_id}-${r.category_id}-${r.document_id ?? "missing"}`}>
                  <TableCell>
                    <Link href={`/employees/${r.employee_id}/documents${r.document_id ? `#doc-${r.document_id}` : ""}`} className="font-medium text-primary hover:underline">
                      {r.employee_name}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>
                        {r.category_name}
                        {r.replacement_requested && <span className="block text-xs text-muted-foreground">New version requested</span>}
                      </span>
                      {r.document_id && (
                        <DocumentPreview
                          source={{ previewUrl: `/documents/${r.document_id}/preview`, downloadUrl: `/documents/${r.document_id}/file`, title: `${r.category_name} · ${r.employee_name}` }}
                        />
                      )}
                    </div>
                  </TableCell>
                  <TableCell>
                    <StatusBadge tone={COMPLIANCE_TONES[r.state]}>{COMPLIANCE_LABELS[r.state]}</StatusBadge>
                  </TableCell>
                  <TableCell className="tabular-nums">
                    {r.expires_on ? (
                      <>
                        {formatDate(r.expires_on)}
                        <span className="block text-xs text-muted-foreground">
                          {r.days_left! < 0 ? `${-r.days_left!} days ago` : r.days_left === 0 ? "Today" : `in ${r.days_left} days`}
                        </span>
                      </>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="hidden text-sm text-muted-foreground md:table-cell">
                    {r.location_ids.map((l) => locationName.get(l)).filter(Boolean).join(", ") || "—"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {rows.length > LIMIT && <p className="p-3 text-sm text-muted-foreground">Showing the first {LIMIT} of {rows.length}. Narrow the filters to see the rest.</p>}
        </Card>
      )}
    </>
  );
}
