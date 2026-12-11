import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { Plus, Users } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/domain";
import { CheckBadge } from "@/components/check-badge";
import { EmptyState } from "@/components/empty-state";
import { ListFilters } from "@/components/list-filters";
import { PageHeader } from "@/components/page-header";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { FinishDeletingFiles } from "./finish-deleting-files";

export const metadata: Metadata = { title: "Employees" };

const FILTERS = [
  { value: "", label: "Active & on leave" },
  { value: "active", label: "Active" },
  { value: "on_leave", label: "On leave" },
  { value: "inactive", label: "Inactive" },
  { value: "all", label: "All current" },
  { value: "removed", label: "Removed" },
];

export default async function EmployeesPage({ searchParams }: PageProps<"/employees">) {
  const session = await requireOrgSession();
  if (!can(session.active, "employees.view")) redirect("/dashboard");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim().slice(0, 100) : "";
  const status = typeof sp.status === "string" ? sp.status : "";

  const supabase = await createClient();
  let query = supabase
    .from("employees")
    .select("id, first_name, last_name, position, employment_type, status, user_id, ndis_screening_status, ndis_screening_expiry, removed_at, purge_after")
    .eq("organisation_id", session.active.organisationId)
    .order("last_name")
    .limit(200);
  // Removed employees only appear under their own filter.
  if (status === "removed") query = query.not("removed_at", "is", null);
  else {
    query = query.is("removed_at", null);
    if (["active", "on_leave", "inactive"].includes(status)) query = query.eq("status", status);
    else if (status !== "all") query = query.in("status", ["active", "on_leave"]);
  }
  if (q) {
    const safe = q.replace(/[,()*%\\]/g, " ");
    query = query.or(`first_name.ilike.*${safe}*,last_name.ilike.*${safe}*,position.ilike.*${safe}*,email.ilike.*${safe}*`);
  }
  const { data: rows, error } = await query;
  if (error) throw new Error("Couldn't load employees.");
  const canManage = can(session.active, "employees.manage");
  const canRemove = can(session.active, "users.manage");
  const pendingFiles =
    status === "removed" && canRemove
      ? (((await supabase.rpc("pending_storage_purge", { p_org: session.active.organisationId })).data as string[] | null) ?? []).length
      : 0;

  return (
    <>
      <PageHeader
        title="Employees"
        crumbs={[{ label: "Employees" }]}
        actions={
          canManage && (
            <Button asChild>
              <Link href="/employees/new">
                <Plus /> Add employee
              </Link>
            </Button>
          )
        }
      />
      <ListFilters statuses={FILTERS} placeholder="Search by name, position or email" />
      {status === "removed" && (
        <div className="mb-4 flex flex-wrap items-center gap-3 rounded-lg border bg-muted/40 p-3 text-sm">
          <span className="flex-1">
            Removed employees have no access. Their records are kept read-only because of their work history, and anonymised after 7 years.
          </span>
          {pendingFiles > 0 && <FinishDeletingFiles count={pendingFiles} />}
        </div>
      )}
      {rows.length === 0 ? (
        <EmptyState
          icon={Users}
          title={q || status ? "No employees match" : "No employees yet"}
          description={q || status ? "Try a different search or filter." : "Add your support workers and other staff."}
          action={
            canManage && !q && !status ? (
              <Button asChild>
                <Link href="/employees/new">
                  <Plus /> Add employee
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
              <TableHead className="hidden md:table-cell">Position</TableHead>
              <TableHead className="hidden lg:table-cell">Type</TableHead>
              <TableHead>Worker screening</TableHead>
              <TableHead className="hidden sm:table-cell">Sign-in</TableHead>
              <TableHead className="hidden sm:table-cell">Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((e) => (
              <TableRow key={e.id}>
                <TableCell>
                  <Link href={`/employees/${e.id}`} className="font-medium text-primary hover:underline">
                    {e.first_name} {e.last_name}
                  </Link>
                </TableCell>
                <TableCell className="hidden md:table-cell">{e.position ?? "—"}</TableCell>
                <TableCell className="hidden lg:table-cell">{label(e.employment_type)}</TableCell>
                <TableCell>
                  <CheckBadge status={e.ndis_screening_status} expiry={e.ndis_screening_expiry} />
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  {e.user_id ? <StatusBadge tone="success">Linked</StatusBadge> : <span className="text-muted-foreground">Not invited</span>}
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  {e.removed_at ? <StatusBadge tone="neutral">Removed</StatusBadge> : <StatusBadge value={e.status} />}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}
