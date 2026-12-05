import type { Metadata } from "next";
import Link from "next/link";
import { Building2 } from "lucide-react";
import { requirePlatform } from "@/lib/platform";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/format";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, NativeSelect } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const metadata: Metadata = { title: "Organisations" };

type Row = {
  id: string;
  name: string;
  legal_name: string;
  abn: string;
  state: string;
  plan: string;
  status: "active" | "suspended";
  created_at: string;
  members: number;
  employees: number;
  participants: number;
  locations: number;
  last_activity: string | null;
};

export default async function PlatformOrganisationsPage(props: PageProps<"/platform/organisations">) {
  await requirePlatform();
  const sp = await props.searchParams;
  const q = typeof sp.q === "string" ? sp.q.slice(0, 100) : "";
  const status = sp.status === "active" || sp.status === "suspended" ? sp.status : "";
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_organisations", { p_search: q || null, p_status: status || null });
  if (error) throw new Error("Couldn't load organisations.");
  const rows = (data ?? []) as Row[];

  return (
    <>
      <PageHeader title="Organisations" description="Every provider on CareRoster, with counts only." />
      <form className="mb-4 grid grid-cols-1 items-end gap-2 sm:flex sm:flex-wrap" role="search">
        <div className="grid gap-1 text-xs text-muted-foreground">
          <label htmlFor="org-search">Search name or ABN</label>
          <Input id="org-search" name="q" defaultValue={q} className="text-sm text-foreground sm:w-72" />
        </div>
        <div className="grid gap-1 text-xs text-muted-foreground">
          <label htmlFor="org-status">Status</label>
          <NativeSelect id="org-status" name="status" defaultValue={status} className="text-sm text-foreground sm:w-44">
            <option value="">Any status</option>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
          </NativeSelect>
        </div>
        <Button type="submit" variant="outline" className="min-h-11 sm:min-h-9">
          Filter
        </Button>
      </form>

      {rows.length === 0 ? (
        <EmptyState icon={Building2} title="No organisations match" description={q || status ? "Try a different search or status." : "No provider has signed up yet."} />
      ) : (
        <Table aria-label="Organisations">
          <TableHeader>
            <TableRow>
              <TableHead>Organisation</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Members</TableHead>
              <TableHead className="text-right">Employees</TableHead>
              <TableHead className="text-right">Participants</TableHead>
              <TableHead className="text-right">Locations</TableHead>
              <TableHead>Joined</TableHead>
              <TableHead>Last activity</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((o) => (
              <TableRow key={o.id}>
                <TableCell>
                  <Link href={`/platform/organisations/${o.id}`} className="font-medium text-primary underline-offset-2 hover:underline">
                    {o.name}
                  </Link>
                  <div className="text-xs text-muted-foreground">
                    ABN {o.abn} · {o.state} · {o.plan}
                  </div>
                </TableCell>
                <TableCell>
                  <StatusBadge status={o.status} />
                </TableCell>
                <TableCell className="text-right tabular-nums">{o.members}</TableCell>
                <TableCell className="text-right tabular-nums">{o.employees}</TableCell>
                <TableCell className="text-right tabular-nums">{o.participants}</TableCell>
                <TableCell className="text-right tabular-nums">{o.locations}</TableCell>
                <TableCell>{formatDate(o.created_at)}</TableCell>
                <TableCell>{o.last_activity ? formatDate(o.last_activity) : "—"}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </>
  );
}

export function StatusBadge({ status }: { status: "active" | "suspended" }) {
  return status === "suspended" ? (
    <Badge className="border-transparent bg-destructive text-white">Suspended</Badge>
  ) : (
    <Badge variant="secondary">Active</Badge>
  );
}
