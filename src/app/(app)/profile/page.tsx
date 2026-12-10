import type { Metadata } from "next";
import Link from "next/link";
import { requireOrgSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { label } from "@/lib/domain";
import { CheckBadge, ExpiryBadge } from "@/components/check-badge";
import { PageHeader } from "@/components/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { FileBadge, KeyRound } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ContactForm } from "./contact-form";

export const metadata: Metadata = { title: "My profile" };

export default async function ProfilePage() {
  const session = await requireOrgSession();
  const { organisationId, organisationName, roleName } = session.active;
  const supabase = await createClient();
  const { data: emp } = await supabase
    .from("employees")
    .select("id, first_name, last_name, position, employment_type, phone, address_line1, suburb, state, postcode, ndis_screening_status, ndis_screening_expiry, wwcc_status, wwcc_expiry")
    .eq("organisation_id", organisationId)
    .eq("user_id", session.userId)
    .maybeSingle();
  const { data: certs } = emp
    ? await supabase.from("employee_certifications").select("id, kind, name, expires_on").eq("employee_id", emp.id).order("expires_on", { ascending: true, nullsFirst: false })
    : { data: [] };

  return (
    <>
      <PageHeader
        title="My profile"
        crumbs={[{ label: "Profile" }]}
        actions={
          <Button asChild variant="outline">
            <Link href="/account/security">
              <KeyRound /> Sign-in and security
            </Link>
          </Button>
        }
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>{session.fullName}</CardTitle>
            <CardDescription className="break-all">{session.email}</CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="secondary">{roleName}</Badge>
              <span className="text-muted-foreground">at {organisationName}</span>
            </div>
            {emp && (
              <dl className="grid grid-cols-[minmax(0,9rem)_1fr] gap-x-4 gap-y-2">
                <dt className="text-muted-foreground">Position</dt>
                <dd>{emp.position ?? "—"}</dd>
                <dt className="text-muted-foreground">Employment</dt>
                <dd>{label(emp.employment_type)}</dd>
                <dt className="text-muted-foreground">Worker screening</dt>
                <dd>
                  <CheckBadge status={emp.ndis_screening_status} expiry={emp.ndis_screening_expiry} />
                </dd>
                <dt className="text-muted-foreground">WWCC</dt>
                <dd>
                  <CheckBadge status={emp.wwcc_status} expiry={emp.wwcc_expiry} />
                </dd>
              </dl>
            )}
            <p className="text-muted-foreground">
              To change your password, sign out and use{" "}
              <Link href="/forgot-password" className="text-primary hover:underline">
                Forgot password
              </Link>
              .
            </p>
          </CardContent>
        </Card>

        {emp ? (
          <Card>
            <CardHeader>
              <CardTitle>Contact details</CardTitle>
              <CardDescription>Keep these up to date so your coordinator can reach you.</CardDescription>
            </CardHeader>
            <CardContent>
              <ContactForm values={emp} />
            </CardContent>
          </Card>
        ) : (
          <Card>
            <CardHeader>
              <CardTitle>No employee record</CardTitle>
              <CardDescription>Your login isn&apos;t linked to an employee record in {organisationName}. Administrators link it by inviting you from the employee&apos;s page.</CardDescription>
            </CardHeader>
          </Card>
        )}

        {emp && (
          <Card className="lg:col-span-2">
            <CardHeader>
              <CardTitle className="flex flex-wrap items-center justify-between gap-2">
                Credentials
                <Button asChild size="sm">
                  <Link href="/profile/documents">
                    <FileBadge /> Documents &amp; credentials
                  </Link>
                </Button>
              </CardTitle>
              <CardDescription>Recorded by your administrator. Upload renewals and certificates under Documents &amp; credentials.</CardDescription>
            </CardHeader>
            <CardContent>
              {certs && certs.length ? (
                <ul className="grid gap-2 text-sm">
                  {certs.map((c: { id: string; kind: string; name: string; expires_on: string | null }) => (
                    <li key={c.id} className="flex flex-wrap items-center justify-between gap-2 border-b pb-2 last:border-0">
                      <span>
                        {c.name} <span className="text-muted-foreground">({label(c.kind)})</span>
                      </span>
                      <ExpiryBadge expiry={c.expires_on} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No credentials recorded yet.</p>
              )}
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
