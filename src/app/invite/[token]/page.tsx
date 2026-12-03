import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { CircleAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getSession } from "@/lib/auth/session";
import { isRole, ROLE_LABELS } from "@/lib/auth/permissions";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import AuthLayout from "../../(auth)/layout";
import { AcceptInvitation } from "./accept";

export const metadata: Metadata = { title: "Invitation" };

type Invitation = { organisation_name: string; role: string; role_name?: string | null; email: string; status: "open" | "accepted" | "revoked" | "expired" };

export default function InvitePage({ params }: PageProps<"/invite/[token]">) {
  return (
    <AuthLayout>
      <Suspense fallback={<div className="h-64" />}>
        <InviteContent params={params} />
      </Suspense>
    </AuthLayout>
  );
}

async function InviteContent({ params }: { params: PageProps<"/invite/[token]">["params"] }) {
  const { token } = await params;
  const supabase = await createClient();
  const { data } = await supabase.rpc("get_invitation", { p_token: token });
  const invite = data as Invitation | null;

  if (!invite || invite.status !== "open") {
    const reason = !invite
      ? "This invitation link isn't valid."
      : invite.status === "accepted"
        ? "This invitation has already been used. Sign in to continue."
        : invite.status === "expired"
          ? "This invitation has expired. Ask your administrator to send a new one."
          : "This invitation has been withdrawn. Ask your administrator if you think this is a mistake.";
    return (
      <div className="grid gap-4">
        <h1 className="text-2xl font-semibold tracking-tight">Invitation</h1>
        <Alert variant="destructive">
          <CircleAlert aria-hidden />
          <AlertDescription>{reason}</AlertDescription>
        </Alert>
        <Button asChild variant="outline">
          <Link href="/login">Go to sign in</Link>
        </Button>
      </div>
    );
  }

  const role = invite.role_name || (isRole(invite.role) ? ROLE_LABELS[invite.role] : invite.role);
  const session = await getSession();
  const next = encodeURIComponent(`/invite/${token}`);

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Join {invite.organisation_name}</h1>
        <p className="text-sm text-muted-foreground">
          You&apos;ve been invited as a <strong className="text-foreground">{role}</strong>. This invitation is for{" "}
          <strong className="text-foreground">{invite.email}</strong>.
        </p>
      </div>
      {!session ? (
        <div className="grid gap-3">
          <Button asChild>
            <Link href={`/signup?next=${next}&email=${encodeURIComponent(invite.email)}`}>Create my account</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/login?next=${next}`}>I already have an account</Link>
          </Button>
        </div>
      ) : session.email.toLowerCase() !== invite.email ? (
        <Alert variant="destructive">
          <CircleAlert aria-hidden />
          <AlertDescription>
            You&apos;re signed in as {session.email}. Sign out and sign in as {invite.email} to accept this invitation.
          </AlertDescription>
        </Alert>
      ) : (
        <AcceptInvitation token={token} />
      )}
    </div>
  );
}
