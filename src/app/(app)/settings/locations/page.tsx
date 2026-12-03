import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MapPin } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/domain";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { LocationForm, type LocationValues } from "./location-form";

export const metadata: Metadata = { title: "Service locations" };

export default async function LocationsPage() {
  const session = await requireOrgSession();
  if (!can(session.active.role, "organisation.update")) redirect("/dashboard");
  const supabase = await createClient();
  const { data } = await supabase
    .from("service_locations")
    .select("id, name, kind, address_line1, suburb, state, postcode, phone, active")
    .eq("organisation_id", session.active.organisationId)
    .order("active", { ascending: false })
    .order("name");
  const locations = (data ?? []) as (LocationValues & { id: string })[];

  return (
    <>
      <PageHeader title="Service locations" crumbs={[{ label: "Settings", href: "/settings" }, { label: "Service locations" }]} />
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle>Add a location</CardTitle>
            <CardDescription>
              Head office, branches, SIL homes, community locations and programs. Shifts can be linked to a location. Limiting coordinators to particular locations is planned for a later stage.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <LocationForm />
          </CardContent>
        </Card>
        {locations.length === 0 ? (
          <EmptyState icon={MapPin} title="No locations yet" description="Single-site providers don't need any. Add them if you run several branches, homes or programs." />
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>Locations ({locations.length})</CardTitle>
            </CardHeader>
            <CardContent className="grid gap-2">
              {locations.map((l) => (
                <details key={l.id} className="rounded-lg border">
                  <summary className="flex cursor-pointer flex-wrap items-center gap-2 px-4 py-3 text-sm">
                    <span className="font-medium">{l.name}</span>
                    <Badge variant="secondary">{label(l.kind)}</Badge>
                    {!l.active && <Badge variant="outline">Inactive</Badge>}
                    <span className="text-muted-foreground">{[l.address_line1, l.suburb, l.state].filter(Boolean).join(", ")}</span>
                  </summary>
                  <div className="border-t p-4">
                    <LocationForm values={l} />
                  </div>
                </details>
              ))}
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
