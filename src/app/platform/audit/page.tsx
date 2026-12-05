import type { Metadata } from "next";
import Link from "next/link";
import { ScrollText } from "lucide-react";
import { requirePlatform } from "@/lib/platform";
import { createClient } from "@/lib/supabase/server";
import { PLATFORM_ACTION_LABELS, PLATFORM_ROLE_LABELS, type PlatformRole } from "@/lib/platform-roles";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const metadata: Metadata = { title: "Audit log" };

type Event = {
  id: number;
  created_at: string;
  actor_email: string | null;
  actor_role: PlatformRole | null;
  organisation_id: string | null;
  organisation: string | null;
  action: string;
  target_type: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  outcome: string;
};

const PAGE = 50;

export default async function PlatformAuditPage(props: PageProps<"/platform/audit">) {
  await requirePlatform();
  const sp = await props.searchParams;
  const before = typeof sp.before === "string" && /^\d+$/.test(sp.before) ? Number(sp.before) : null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_audit", { p_org: null, p_before: before, p_limit: PAGE });
  if (error) throw new Error("Couldn't load the audit log.");
  const events = (data ?? []) as Event[];

  return (
    <>
      <PageHeader
        title="Platform audit log"
        description="Every platform action, with who did it and why. Entries can't be edited or deleted, by anyone."
      />
      {events.length === 0 ? (
        <EmptyState icon={ScrollText} title="No platform actions yet" />
      ) : (
        <>
          <Table aria-label="Platform audit log">
            <TableHeader>
              <TableRow>
                <TableHead>When (Sydney)</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Reason and details</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {events.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="whitespace-nowrap">
                    {new Date(e.created_at).toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" })}
                  </TableCell>
                  <TableCell>
                    <div>{e.actor_email ?? "system"}</div>
                    {e.actor_role && <div className="text-xs text-muted-foreground">{PLATFORM_ROLE_LABELS[e.actor_role]}</div>}
                  </TableCell>
                  <TableCell>
                    <div className="font-medium">{PLATFORM_ACTION_LABELS[e.action] ?? e.action}</div>
                    {e.organisation && e.organisation_id && (
                      <Link href={`/platform/organisations/${e.organisation_id}`} className="text-xs text-primary underline underline-offset-2">
                        {e.organisation}
                      </Link>
                    )}
                  </TableCell>
                  <TableCell className="max-w-md">
                    <div>{e.reason ?? "—"}</div>
                    {Object.keys(e.metadata ?? {}).length > 0 && (
                      <div className="text-xs text-muted-foreground">
                        {Object.entries(e.metadata)
                          .map(([k, v]) => `${k.replace(/_/g, " ")}: ${typeof v === "string" ? PLATFORM_ROLE_LABELS[v as PlatformRole] ?? v : String(v)}`)
                          .join(" · ")}
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          {events.length === PAGE && (
            <Link href={`/platform/audit?before=${events[events.length - 1].id}`} className="mt-4 inline-block text-sm text-primary underline underline-offset-2">
              Older entries
            </Link>
          )}
        </>
      )}
    </>
  );
}
