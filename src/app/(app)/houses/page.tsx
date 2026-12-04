import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { House } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { canAny } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/domain";
import { todayIn } from "@/lib/documents";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent } from "@/components/ui/card";

export const metadata: Metadata = { title: "Houses" };

export default async function HousesPage() {
  const session = await requireOrgSession();
  if (!canAny(session.active, ["shifts.view_all", "employees.view", "houses.manage"])) redirect("/dashboard");
  const { organisationId, timezone, locationIds } = session.active;
  const supabase = await createClient();
  let q = supabase
    .from("service_locations")
    .select("id, name, kind, suburb")
    .eq("organisation_id", organisationId)
    .eq("active", true)
    .order("name");
  if (locationIds !== null) q = q.in("id", locationIds.length ? locationIds : ["00000000-0000-0000-0000-000000000000"]);
  const [{ data: locations }, { data: team }] = await Promise.all([
    q,
    supabase.from("house_assignments").select("location_id, starts_on, ends_on").eq("organisation_id", organisationId),
  ]);
  const today = todayIn(timezone);
  const teamSize = (id: string) =>
    (team ?? []).filter((a) => a.location_id === id && a.starts_on <= today && (!a.ends_on || a.ends_on >= today)).length;
  const sorted = [...(locations ?? [])].sort((a, b) => Number(b.kind === "sil_home") - Number(a.kind === "sil_home") || a.name.localeCompare(b.name));

  return (
    <>
      <PageHeader title="Houses" description="Each house or location's team, staffing needs and coverage." />
      {sorted.length === 0 ? (
        <EmptyState icon={House} title="No locations yet" description="Add houses and other locations in Settings → Locations." />
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {sorted.map((l) => (
            <Link key={l.id} href={`/houses/${l.id}`} className="rounded-xl focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none">
              <Card className="h-full transition-colors hover:border-primary/50">
                <CardContent className="grid gap-1 py-4">
                  <span className="font-medium">{l.name}</span>
                  <span className="text-sm text-muted-foreground">
                    {[label(l.kind), l.suburb].filter(Boolean).join(" · ")}
                  </span>
                  <span className="text-sm">{teamSize(l.id)} on the team</span>
                </CardContent>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}
