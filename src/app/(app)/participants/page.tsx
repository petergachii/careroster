import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus, UserRound } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { formatDate, fullName } from "@/lib/format";
import { EmptyState } from "@/components/empty-state";
import { ListFilters } from "@/components/list-filters";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const metadata: Metadata = { title: "Participants" };

const FILTERS = [
  { value: "", label: "Current (active & inactive)" },
  { value: "active", label: "Active" },
  { value: "inactive", label: "Inactive" },
  { value: "discharged", label: "Discharged" },
  { value: "archived", label: "Archived" },
];

export default async function ParticipantsPage({ searchParams }: PageProps<"/participants">) {
  const session = await requireOrgSession();
  if (!can(session.active, "participants.view")) redirect("/dashboard");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const status = typeof sp.status === "string" ? sp.status : "";

  const supabase = await createClient();
  let query = supabase
    .from("participants")
    .select("id, first_name, last_name, preferred_name, ndis_number, suburb, status, service_commencement_date")
    .eq("organisation_id", session.active.organisationId)
    .order("last_name")
    .limit(200);
  if (status === "archived") query = query.not("archived_at", "is", null);
  else {
    query = query.is("archived_at", null);
    if (["active", "inactive", "discharged"].includes(status)) query = query.eq("status", status);
    else query = query.in("status", ["active", "inactive"]);
  }
  if (q) {
    // Escape PostgREST filter syntax characters; values are still parameterised by PostgREST.
    const safe = q.replace(/[,()*%\\]/g, " ");
    query = query.or(`first_name.ilike.*${safe}*,last_name.ilike.*${safe}*,preferred_name.ilike.*${safe}*,ndis_number.ilike.*${safe}*`);
  }
  const { data: rows, error } = await query;
  if (error) throw new Error("Couldn't load participants.");
  const canManage = can(session.active, "participants.manage");
  // New participants have no location yet, so only organisation-wide staff create them.
  const canCreate = canManage && session.active.locationIds === null;

  return (
    <>
      <PageHeader
        title="Participants"
        crumbs={[{ label: "Participants" }]}
        actions={
          canCreate && (
            <Button asChild>
              <Link href="/participants/new">
                <Plus /> Add participant
              </Link>
            </Button>
          )
        }
      />
      <ListFilters statuses={FILTERS} placeholder="Search by name or NDIS number" />
      {rows.length === 0 ? (
        <EmptyState
          icon={UserRound}
          title={q || status ? "No participants match" : "No participants yet"}
          description={q || status ? "Try a different search or filter." : "Add the people your organisation supports."}
          action={
            canCreate && !q && !status ? (
              <Button asChild>
                <Link href="/participants/new">
                  <Plus /> Add participant
                </Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead className="hidden md:table-cell">NDIS number</TableHead>
              <TableHead className="hidden sm:table-cell">Suburb</TableHead>
              <TableHead className="hidden lg:table-cell">Service start</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((p) => (
              <TableRow key={p.id}>
                <TableCell>
                  <Link href={`/participants/${p.id}`} className="font-medium text-primary hover:underline">
                    {fullName(p)}
                  </Link>
                </TableCell>
                <TableCell className="hidden font-mono text-xs md:table-cell">{p.ndis_number ?? "—"}</TableCell>
                <TableCell className="hidden sm:table-cell">{p.suburb ?? "—"}</TableCell>
                <TableCell className="hidden lg:table-cell">{formatDate(p.service_commencement_date)}</TableCell>
                <TableCell>
                  <StatusBadge value={p.status} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
      {rows.length === 200 && <p className="mt-3 text-sm text-muted-foreground">Showing the first 200. Refine your search to see others.</p>}
    </>
  );
}
