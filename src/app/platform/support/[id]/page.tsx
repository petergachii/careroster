import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { requirePlatform } from "@/lib/platform";
import { createClient } from "@/lib/supabase/server";
import { SUPPORT_SECTION_LABELS, SUPPORT_SECTIONS, type SupportSection } from "@/lib/support";
import { cn } from "@/lib/utils";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SupportSessionRow } from "../sessions-table";
import { SupportBanner } from "./support-banner";
import { ChangeRole } from "./change-role";

export const metadata: Metadata = { title: "Support session" };

type Rows = Record<string, unknown>[];
const when = (v: unknown) => (typeof v === "string" && v ? new Date(v).toLocaleString("en-AU", { timeZone: "Australia/Sydney", dateStyle: "medium", timeStyle: "short" }) : "—");
const text = (v: unknown) => (v === null || v === undefined || v === "" ? "—" : typeof v === "boolean" ? (v ? "Yes" : "No") : Array.isArray(v) ? v.join(", ") : String(v));

function DataTable({ rows, columns, label }: { rows: Rows; columns: [string, string, ((v: unknown) => string)?][]; label: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">Nothing recorded.</p>;
  return (
    <Table aria-label={label}>
      <TableHeader>
        <TableRow>
          {columns.map(([, h]) => (
            <TableHead key={h}>{h}</TableHead>
          ))}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, i) => (
          <TableRow key={i}>
            {columns.map(([k, h, f]) => (
              <TableCell key={h} className="max-w-md align-top">
                {(f ?? text)(r[k])}
              </TableCell>
            ))}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export default async function SupportSessionPage(props: PageProps<"/platform/support/[id]">) {
  await requirePlatform("platform_support_admin");
  const { id } = await props.params;
  const sp = await props.searchParams;
  const section: SupportSection = SUPPORT_SECTIONS.includes(sp.section as SupportSection) ? (sp.section as SupportSection) : "overview";
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const supabase = await createClient();
  const { data: list } = await supabase.rpc("platform_support_sessions", { p_org: null });
  const s = ((list ?? []) as SupportSessionRow[]).find((x) => x.id === id && x.requested_by_me);
  if (!s) notFound();

  if (s.status !== "active") {
    return (
      <Alert>
        <AlertTitle>This support session isn&apos;t active</AlertTitle>
        <AlertDescription>
          It has {s.status === "pending_approval" ? "not been approved yet" : "ended or expired"}. Start a new one from{" "}
          <Link className="underline" href={`/platform/organisations/${s.organisation_id}`}>
            {s.organisation}
          </Link>
          .
        </AlertDescription>
      </Alert>
    );
  }

  const { data, error } = await supabase.rpc("platform_support_view", { p_session: id, p_section: section });
  if (error) throw new Error("Couldn't load this section.");
  const roles =
    s.scope === "write" && section === "members"
      ? (((await supabase.rpc("platform_support_view", { p_session: id, p_section: "roles" })).data ?? []) as { id: string; name: string }[])
      : [];

  return (
    <>
      <SupportBanner session={s} />
      <h1 className="mb-1 text-2xl font-semibold">{s.organisation}</h1>
      <p className="mb-4 text-sm text-muted-foreground">Reason: {s.reason}</p>
      <nav aria-label="Support sections" className="mb-4 overflow-x-auto">
        <ul className="flex gap-1">
          {SUPPORT_SECTIONS.map((k) => (
            <li key={k}>
              <Link
                href={`/platform/support/${id}?section=${k}`}
                aria-current={k === section ? "page" : undefined}
                className={cn("inline-flex min-h-11 items-center rounded-md px-3 text-sm whitespace-nowrap", k === section ? "bg-primary text-primary-foreground" : "hover:bg-muted")}
              >
                {SUPPORT_SECTION_LABELS[k].replace(/ \(.*\)$/, "")}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <p className="mb-3 text-xs text-muted-foreground">{SUPPORT_SECTION_LABELS[section]}. Opening this section was recorded and is visible to the organisation.</p>
      <SectionView section={section} data={data} sessionId={id} roles={roles} canWrite={s.scope === "write"} />
    </>
  );
}

function SectionView({ section, data, sessionId, roles, canWrite }: { section: SupportSection; data: unknown; sessionId: string; roles: { id: string; name: string }[]; canWrite: boolean }) {
  const rows = (Array.isArray(data) ? data : []) as Rows;
  switch (section) {
    case "overview": {
      const o = data as { name: string; legal_name: string; abn: string; timezone: string; plan: string; state: string; settings: unknown; counts: Record<string, number>; document_categories: Rows };
      return (
        <div className="grid gap-6">
          <dl className="grid gap-3 text-sm sm:grid-cols-3">
            {[
              ["Legal name", o.legal_name],
              ["ABN", o.abn],
              ["State", o.state],
              ["Time zone", o.timezone],
              ["Plan", o.plan],
              ...Object.entries(o.counts).map(([k, v]) => [k.replace(/_/g, " "), String(v)]),
            ].map(([k, v]) => (
              <div key={k}>
                <dt className="text-muted-foreground capitalize">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>
          <div>
            <h2 className="mb-2 font-medium">Document categories</h2>
            <DataTable label="Document categories" rows={o.document_categories} columns={[["name", "Name"], ["required", "Required"], ["blocks_rostering", "Blocks rostering"], ["active", "Active"]]} />
          </div>
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">Organisation settings (raw)</summary>
            <pre className="mt-2 overflow-x-auto rounded-md bg-muted p-3 text-xs">{JSON.stringify(o.settings, null, 2)}</pre>
          </details>
        </div>
      );
    }
    case "members":
      return canWrite ? (
        <MembersWithRoleChange rows={rows} sessionId={sessionId} roles={roles} />
      ) : (
        <DataTable
          label="Members"
          rows={rows}
          columns={[["email", "Email"], ["name", "Name"], ["role", "Role"], ["status", "Status", (v) => text(v).replace(/_/g, " ")], ["all_locations", "All locations"], ["last_sign_in", "Last sign-in", when]]}
        />
      );
    case "roles":
      return <DataTable label="Roles" rows={rows} columns={[["name", "Role"], ["system_role", "Built-in"], ["base", "Uses"], ["active", "Active"], ["members", "Members"], ["permissions", "Permissions"]]} />;
    case "locations":
      return <DataTable label="Locations" rows={rows} columns={[["name", "Name"], ["kind", "Kind", (v) => text(v).replace(/_/g, " ")], ["suburb", "Suburb"], ["active", "Active"]]} />;
    case "employees":
      return <DataTable label="Employees" rows={rows} columns={[["name", "Name"], ["status", "Status"], ["screening", "Screening"], ["screening_expiry", "Screening expiry"], ["has_login", "Has a login"], ["created", "Added", when]]} />;
    case "shifts": {
      const d = data as { by_status: Record<string, number>; shifts: Rows };
      return (
        <div className="grid gap-4">
          <p className="text-sm">
            {Object.entries(d.by_status).length === 0 ? "No shifts in the next 14 days." : Object.entries(d.by_status).map(([k, v]) => `${v} ${k.replace(/_/g, " ")}`).join(" · ")}
          </p>
          <DataTable label="Shifts" rows={d.shifts} columns={[["title", "Shift"], ["starts_at", "Starts", when], ["location", "Location"], ["status", "Status"], ["required_workers", "Needed"], ["assigned", "Assigned"]]} />
        </div>
      );
    }
    case "documents":
      return <DataTable label="Documents" rows={rows} columns={[["employee", "Employee"], ["category", "Category"], ["status", "Status"], ["expires_on", "Expires"], ["uploaded", "Uploaded", when]]} />;
    case "audit":
      return <DataTable label="Activity" rows={rows} columns={[["at", "When", when], ["actor", "Who"], ["action", "Action"], ["entity", "Record"], ["reason", "Reason"]]} />;
  }
}

function MembersWithRoleChange({ rows, sessionId, roles }: { rows: Rows; sessionId: string; roles: { id: string; name: string }[] }) {
  return (
    <Table aria-label="Members">
      <TableHeader>
        <TableRow>
          <TableHead>Email</TableHead>
          <TableHead>Role</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>Change role</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={String(r.membership_id)}>
            <TableCell>{text(r.email)}</TableCell>
            <TableCell>{text(r.role)}</TableCell>
            <TableCell>{text(r.status).replace(/_/g, " ")}</TableCell>
            <TableCell>
              <ChangeRole sessionId={sessionId} membershipId={String(r.membership_id)} currentRoleId={String(r.role_id)} roles={roles} email={text(r.email)} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
