import type { Metadata } from "next";
import Link from "next/link";
import { Building2, Database, HardDrive, MapPin, ShieldCheck, UserRound, Users } from "lucide-react";
import { requirePlatform } from "@/lib/platform";
import { createClient } from "@/lib/supabase/server";
import { formatBytes } from "@/lib/documents";
import { PLATFORM_ACTION_LABELS } from "@/lib/platform-roles";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = { title: "Overview" };

type Overview = {
  organisations: number;
  suspended: number;
  employees: number;
  participants: number;
  locations: number;
  members: number;
  users: number;
  active_users_30d: number;
  pending_invitations: number;
  platform_admins: number;
  storage: Record<string, { files: number; bytes: number }>;
  recent_events: { id: number; created_at: string; action: string; actor_email: string | null; organisation: string | null; reason: string | null; outcome: string }[];
};

const BUCKET_LABELS: Record<string, string> = { "employee-documents": "Employee documents", logos: "Logos" };

export default async function PlatformOverviewPage() {
  await requirePlatform();
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_overview");
  if (error || !data) throw new Error("Couldn't load the platform overview.");
  const o = data as Overview;
  const storageTotal = Object.values(o.storage).reduce((n, b) => n + Number(b.bytes), 0);

  const tiles = [
    { label: "Organisations", value: o.organisations, note: o.suspended ? `${o.suspended} suspended` : "None suspended", icon: Building2, href: "/platform/organisations" },
    { label: "Employees", value: o.employees, note: "Active and on leave, all organisations", icon: Users },
    { label: "Participants", value: o.participants, note: "Not archived", icon: UserRound },
    { label: "Locations and houses", value: o.locations, note: "All organisations", icon: MapPin },
    { label: "Accounts", value: o.users, note: `${o.active_users_30d} signed in within 30 days`, icon: ShieldCheck },
    { label: "Storage", value: formatBytes(storageTotal), note: "Supabase Storage, all buckets", icon: HardDrive },
  ];

  return (
    <>
      <PageHeader title="Platform overview" description="Counts across every organisation. No employee or participant details are shown here." />
      <section aria-label="Platform totals" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t) => {
          const body = (
            <Card className="h-full gap-2 py-4">
              <CardContent className="grid gap-1 px-4">
                <div className="flex items-center justify-between text-sm text-muted-foreground">
                  {t.label}
                  <t.icon className="size-4" aria-hidden />
                </div>
                <p className="text-2xl font-semibold tabular-nums">{t.value}</p>
                <p className="text-xs text-muted-foreground">{t.note}</p>
              </CardContent>
            </Card>
          );
          return t.href ? (
            <Link key={t.label} href={t.href} className="rounded-xl focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none">
              {body}
            </Link>
          ) : (
            <div key={t.label}>{body}</div>
          );
        })}
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Recent platform events</CardTitle>
          </CardHeader>
          <CardContent>
            {o.recent_events.length === 0 ? (
              <p className="text-sm text-muted-foreground">No platform actions yet.</p>
            ) : (
              <ul className="grid gap-3 text-sm">
                {o.recent_events.map((e) => (
                  <li key={e.id} className="grid gap-0.5">
                    <span className="font-medium">
                      {PLATFORM_ACTION_LABELS[e.action] ?? e.action}
                      {e.organisation ? `: ${e.organisation}` : ""}
                    </span>
                    <span className="text-muted-foreground">
                      {new Date(e.created_at).toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" })} · {e.actor_email ?? "system"}
                      {e.reason ? ` · ${e.reason}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            <Link href="/platform/audit" className="mt-4 inline-block text-sm text-primary underline underline-offset-2">
              Full audit log
            </Link>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Activity and storage</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm">
            <p>
              <span className="font-medium tabular-nums">{o.members}</span> active organisation memberships,{" "}
              <span className="font-medium tabular-nums">{o.pending_invitations}</span> invitations waiting, and{" "}
              <span className="font-medium tabular-nums">{o.platform_admins}</span> platform administrators.
            </p>
            <ul className="grid gap-1">
              {Object.entries(o.storage).map(([bucket, b]) => (
                <li key={bucket} className="flex justify-between gap-4">
                  <span>{BUCKET_LABELS[bucket] ?? bucket}</span>
                  <span className="tabular-nums text-muted-foreground">
                    {b.files} files · {formatBytes(Number(b.bytes))}
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex items-start gap-2 rounded-md border bg-muted/40 p-3 text-muted-foreground">
              <Database className="mt-0.5 size-4 shrink-0" aria-hidden />
              <p>
                Subscriptions and revenue appear once billing is set up; there is no billing data yet. Application errors and infrastructure
                usage are in the Vercel and Supabase dashboards; integration and migration health arrive with those features.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  );
}
