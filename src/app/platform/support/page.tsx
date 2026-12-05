import type { Metadata } from "next";
import { LifeBuoy } from "lucide-react";
import { atLeast, requirePlatform } from "@/lib/platform";
import { createClient } from "@/lib/supabase/server";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { SessionsTable, type SupportSessionRow } from "./sessions-table";

export const metadata: Metadata = { title: "Support access" };

export default async function SupportSessionsPage() {
  const access = await requirePlatform("platform_support_admin");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("platform_support_sessions", { p_org: null });
  if (error) throw new Error("Couldn't load support sessions.");
  const rows = (data ?? []) as SupportSessionRow[];
  return (
    <>
      <PageHeader
        title="Support access"
        description="Time-limited access to one organisation, with a reason. Read-only by default; making changes needs a second superadmin. The organisation is told and sees everything you open. Start a session from the organisation's page."
      />
      {rows.length === 0 ? (
        <EmptyState icon={LifeBuoy} title="No support sessions yet" description="Open an organisation and use Support access." />
      ) : (
        <SessionsTable rows={rows} isSuperadmin={atLeast(access.role, "platform_superadmin")} />
      )}
    </>
  );
}
