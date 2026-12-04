import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { getMyInvitations } from "@/lib/invitations";
import { formatDateTime } from "@/lib/format";
import { Button } from "@/components/ui/button";
import AuthLayout from "../(auth)/layout";
import { AcceptInvitationButton } from "./accept-button";

export const metadata: Metadata = { title: "Your invitations" };

/**
 * Where people land after signing in when they have been invited somewhere.
 * Found by their verified email, so it works however they got here.
 */
export default function InvitationsPage() {
  return (
    <AuthLayout>
      <Suspense fallback={<div className="h-64" />}>
        <Invitations />
      </Suspense>
    </AuthLayout>
  );
}

async function Invitations() {
  const session = await getSession();
  if (!session) redirect("/login?next=/invitations");
  const invitations = (await getMyInvitations()).filter((i) => !i.alreadyMember);
  if (invitations.length === 0) redirect(session.active ? "/dashboard" : "/onboarding?new=1");
  const tz = session.active?.timezone ?? "Australia/Sydney";

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          {invitations.length === 1 ? "You've been invited" : "Your invitations"}
        </h1>
        <p className="text-sm text-muted-foreground">Signed in as {session.email}.</p>
      </div>
      <ul className="grid gap-4">
        {invitations.map((i) => (
          <li key={i.id} className="grid gap-3 rounded-lg border p-4">
            <div className="grid gap-1 text-sm">
              <p className="text-base font-medium">{i.organisationName}</p>
              <p className="text-muted-foreground">
                Role: <span className="text-foreground">{i.roleName}</span>
                {i.invitedByName && <> · invited by {i.invitedByName}</>}
              </p>
              <p className="text-muted-foreground">Open until {formatDateTime(i.expiresAt, tz)}</p>
            </div>
            <AcceptInvitationButton id={i.id} organisationName={i.organisationName} />
          </li>
        ))}
      </ul>
      <div className="grid gap-2 border-t pt-4 text-sm text-muted-foreground">
        {session.active ? (
          <Button asChild variant="outline">
            <Link href="/dashboard">Back to {session.active.organisationName}</Link>
          </Button>
        ) : (
          <p>
            Not what you expected?{" "}
            <Link href="/onboarding?new=1" className="font-medium text-primary hover:underline">
              Set up a new organisation instead
            </Link>
          </p>
        )}
      </div>
    </div>
  );
}
