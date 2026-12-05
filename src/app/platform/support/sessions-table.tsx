import Link from "next/link";
import { SUPPORT_STATUS_LABELS, type SupportStatus } from "@/lib/support";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { SessionActions } from "./session-actions";

export type SupportSessionRow = {
  id: string;
  organisation_id: string;
  organisation: string;
  requested_by: string;
  requested_by_me: boolean;
  scope: "read" | "write";
  reason: string;
  minutes: number;
  requested_at: string;
  approved_by: string | null;
  starts_at: string | null;
  expires_at: string | null;
  ended_at: string | null;
  status: SupportStatus;
  views: number;
};

const when = (v: string | null) => (v ? new Date(v).toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" }) : "—");

export function SessionsTable({ rows, isSuperadmin, showOrganisation = true }: { rows: SupportSessionRow[]; isSuperadmin: boolean; showOrganisation?: boolean }) {
  return (
    <Table aria-label="Support sessions">
      <TableHeader>
        <TableRow>
          {showOrganisation && <TableHead>Organisation</TableHead>}
          <TableHead>By</TableHead>
          <TableHead>Access</TableHead>
          <TableHead>Reason</TableHead>
          <TableHead>When (Sydney)</TableHead>
          <TableHead className="sr-only">Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((s) => (
          <TableRow key={s.id}>
            {showOrganisation && (
              <TableCell>
                <Link href={`/platform/organisations/${s.organisation_id}`} className="text-primary underline-offset-2 hover:underline">
                  {s.organisation}
                </Link>
              </TableCell>
            )}
            <TableCell>{s.requested_by}</TableCell>
            <TableCell>
              <div className="flex flex-wrap gap-1">
                <Badge variant={s.status === "active" ? "default" : "secondary"}>{SUPPORT_STATUS_LABELS[s.status]}</Badge>
                <Badge variant="outline">{s.scope === "write" ? "Can make changes" : "Read-only"}</Badge>
              </div>
              <div className="mt-1 text-xs text-muted-foreground">{s.views} views</div>
            </TableCell>
            <TableCell className="max-w-xs">{s.reason}</TableCell>
            <TableCell className="whitespace-nowrap">
              <div>{s.starts_at ? when(s.starts_at) : `Requested ${when(s.requested_at)}`}</div>
              <div className="text-xs text-muted-foreground">{s.starts_at ? `until ${when(s.ended_at ?? s.expires_at)}` : `${s.minutes} minutes once approved`}</div>
            </TableCell>
            <TableCell className="text-right">
              <SessionActions session={s} isSuperadmin={isSuperadmin} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
