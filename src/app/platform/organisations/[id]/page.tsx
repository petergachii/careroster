import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { requirePlatform, atLeast } from "@/lib/platform";
import { createClient } from "@/lib/supabase/server";
import { formatBytes } from "@/lib/documents";
import { formatDate } from "@/lib/format";
import { PLATFORM_ACTION_LABELS } from "@/lib/platform-roles";
import { PageHeader } from "@/components/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "../page";
import { StatusControl } from "./status-control";
import { SupportStart } from "./support-start";
import { SessionsTable, type SupportSessionRow } from "../../support/sessions-table";

export const metadata: Metadata = { title: "Organisation" };

type Detail = {
  id: string;
  name: string;
  legal_name: string;
  trading_name: string | null;
  abn: string;
  business_email: string;
  phone: string;
  suburb: string;
  state: string;
  timezone: string;
  plan: string;
  created_at: string;
  status: "active" | "suspended";
  suspended_at: string | null;
  suspension_reason: string | null;
  reactivated_at: string | null;
  counts: Record<string, number>;
  last_activity: string | null;
  events: { id: number; created_at: string; action: string; actor_email: string | null; reason: string | null }[];
};

const COUNT_LABELS: [string, string][] = [
  ["members", "Members"],
  ["administrators", "Administrators"],
  ["employees", "Employees"],
  ["participants", "Participants"],
  ["locations", "Locations and houses"],
  ["shifts_30d", "Shifts in the last 30 days"],
  ["documents", "Employee documents"],
  ["roles", "Active roles"],
];

export default async function PlatformOrganisationPage(props: PageProps<"/platform/organisations/[id]">) {
  const access = await requirePlatform();
  const { id } = await props.params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_organisation", { p_org: id });
  if (error?.code === "P0002" || !data) notFound();
  if (error) throw new Error("Couldn't load the organisation.");
  const o = data as Detail;
  const canSupport = atLeast(access.role, "platform_support_admin");
  const sessions = canSupport ? (((await supabase.rpc("platform_support_sessions", { p_org: id })).data ?? []) as SupportSessionRow[]) : [];

  return (
    <>
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-2">
            {o.name} <StatusBadge status={o.status} />
          </span>
        }
        description={o.trading_name && o.trading_name !== o.legal_name ? o.legal_name : undefined}
        crumbs={[{ label: "Organisations", href: "/platform/organisations" }, { label: o.name }]}
      />

      {o.status === "suspended" && (
        <Alert variant="destructive" className="mb-6">
          <AlertTitle>Suspended {o.suspended_at ? formatDate(o.suspended_at) : ""}</AlertTitle>
          <AlertDescription>
            {o.suspension_reason} Members can&apos;t open this organisation until it&apos;s reactivated. All of its data is kept.
          </AlertDescription>
        </Alert>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Profile</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              {[
                ["ABN", o.abn],
                ["State", `${o.suburb}, ${o.state}`],
                ["Business email", o.business_email],
                ["Phone", o.phone],
                ["Time zone", o.timezone],
                ["Plan", o.plan],
                ["Joined", formatDate(o.created_at)],
                ["Last activity", o.last_activity ? formatDate(o.last_activity) : "—"],
              ].map(([k, v]) => (
                <div key={k} className="grid gap-0.5">
                  <dt className="text-muted-foreground">{k}</dt>
                  <dd className="break-words">{v}</dd>
                </div>
              ))}
            </dl>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Statistics</CardTitle>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-2 text-sm">
              {COUNT_LABELS.map(([k, label]) => (
                <div key={k} className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="tabular-nums">{o.counts[k] ?? 0}</dd>
                </div>
              ))}
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Document storage</dt>
                <dd className="tabular-nums">{formatBytes(Number(o.counts.storage_bytes ?? 0))}</dd>
              </div>
            </dl>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Platform history</CardTitle>
          </CardHeader>
          <CardContent>
            {o.events.length === 0 ? (
              <p className="text-sm text-muted-foreground">No platform actions for this organisation.</p>
            ) : (
              <ul className="grid gap-3 text-sm">
                {o.events.map((e) => (
                  <li key={e.id} className="grid gap-0.5">
                    <span className="font-medium">{PLATFORM_ACTION_LABELS[e.action] ?? e.action}</span>
                    <span className="text-muted-foreground">
                      {new Date(e.created_at).toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" })} ·{" "}
                      {e.actor_email ?? "system"}
                      {e.reason ? ` · ${e.reason}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Access</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm">
            {atLeast(access.role, "platform_superadmin") ? (
              <StatusControl organisationId={o.id} organisationName={o.name} status={o.status} />
            ) : (
              <p className="text-muted-foreground">Only platform superadmins can suspend or reactivate organisations.</p>
            )}
            <p className="text-muted-foreground">
              Suspending pauses every member&apos;s access and deletes nothing. Reactivating restores exactly the people who had access, so anyone the
              organisation had suspended itself stays suspended. Deleting an organisation is a separate, manual process (export first, then a holding
              period).
            </p>
          </CardContent>
        </Card>
        {canSupport && (
          <Card className="lg:col-span-3">
            <CardHeader>
              <CardTitle>Support access</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-6 lg:grid-cols-3">
              <div className="grid content-start gap-2 text-sm">
                <p className="text-muted-foreground">
                  Look into this organisation for a limited time, with a reason its administrators can see. You won&apos;t see participant records,
                  progress notes or files.
                </p>
                <SupportStart organisationId={o.id} />
              </div>
              <div className="lg:col-span-2">
                {sessions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No support sessions for this organisation yet.</p>
                ) : (
                  <SessionsTable rows={sessions} isSuperadmin={atLeast(access.role, "platform_superadmin")} showOrganisation={false} />
                )}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
