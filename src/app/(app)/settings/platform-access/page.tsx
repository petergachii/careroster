import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ShieldCheck } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can, canAny } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { SUPPORT_ACTION_LABELS, SUPPORT_SECTION_LABELS, SUPPORT_STATUS_LABELS, type SupportStatus } from "@/lib/support";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { EndSupportSession } from "./end-session";

export const metadata: Metadata = { title: "Platform support access" };

type Session = {
  id: string;
  requested_by: string;
  scope: "read" | "write";
  reason: string;
  requested_at: string;
  approved_by: string | null;
  starts_at: string | null;
  expires_at: string | null;
  ended_at: string | null;
  status: SupportStatus;
  activity: { at: string; action: string; section: string | null; detail: Record<string, unknown>; reason: string | null }[];
};

export default async function PlatformAccessPage() {
  const session = await requireOrgSession();
  if (!canAny(session.active, ["audit.view", "users.manage"])) redirect("/settings");
  const { organisationId, timezone } = session.active;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("organisation_support_sessions", { p_org: organisationId });
  if (error) throw new Error("Couldn't load platform support access.");
  const sessions = (data ?? []) as Session[];
  const canEnd = can(session.active, "users.manage");
  const when = (v: string | null) => (v ? new Date(v).toLocaleString("en-AU", { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }) : "—");

  return (
    <>
      <PageHeader
        title="Platform support access"
        description="Every time CareRoster support looked at your organisation: who, why, for how long and exactly what they opened. Support can't sign in as you, can't see participant records, notes or files, and can only make changes after a second CareRoster superadmin approves."
        crumbs={[{ label: "Settings", href: "/settings" }, { label: "Platform support access" }]}
      />
      {sessions.length === 0 ? (
        <EmptyState icon={ShieldCheck} title="CareRoster support has never accessed your organisation" description="If they do, your administrators are notified straight away and it appears here." />
      ) : (
        <div className="grid gap-4">
          {sessions.map((s) => (
            <Card key={s.id} className={s.status === "active" ? "border-warning" : undefined}>
              <CardHeader>
                <CardTitle className="flex flex-wrap items-center gap-2 text-base">
                  {s.requested_by}
                  <Badge variant={s.status === "active" ? "default" : "secondary"}>{SUPPORT_STATUS_LABELS[s.status]}</Badge>
                  <Badge variant="outline">{s.scope === "write" ? "Can make changes" : "Read-only"}</Badge>
                </CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3 text-sm">
                <p>
                  <span className="text-muted-foreground">Reason: </span>
                  {s.reason}
                </p>
                <p className="text-muted-foreground">
                  {s.starts_at ? `From ${when(s.starts_at)} until ${when(s.ended_at ?? s.expires_at)}` : `Requested ${when(s.requested_at)}, waiting for approval`}
                  {s.approved_by ? ` · approved by ${s.approved_by}` : ""}
                </p>
                {s.activity.length > 0 && (
                  <details>
                    <summary className="cursor-pointer font-medium">What they did ({s.activity.length})</summary>
                    <ul className="mt-2 grid gap-1">
                      {s.activity.map((a, i) => (
                        <li key={i}>
                          <span className="text-muted-foreground">{when(a.at)}</span> · {SUPPORT_ACTION_LABELS[a.action] ?? a.action}
                          {a.section ? `: ${SUPPORT_SECTION_LABELS[a.section] ?? a.section}` : ""}
                          {a.action === "support_role_changed" && a.detail ? ` (${String(a.detail.member)} → ${String(a.detail.role)})` : ""}
                          {a.reason ? `. ${a.reason}` : ""}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
                {canEnd && (s.status === "active" || s.status === "pending_approval") && <EndSupportSession sessionId={s.id} />}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
