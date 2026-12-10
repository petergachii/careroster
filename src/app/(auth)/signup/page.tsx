import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { safeNextPath } from "@/lib/validation/auth";
import { SignUpForm } from "../auth-forms";

export const metadata: Metadata = { title: "Create account" };

export default function SignUpPage({ searchParams }: PageProps<"/signup">) {
  return (
    <div className="grid gap-6">
      <Suspense fallback={<div className="h-72" />}>
        <Form searchParams={searchParams} />
      </Suspense>
      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-primary hover:underline">
          Sign in
        </Link>
      </p>
    </div>
  );
}

async function Form({ searchParams }: { searchParams: PageProps<"/signup">["searchParams"] }) {
  const sp = await searchParams;
  if (await getSession()) redirect(safeNextPath(typeof sp.next === "string" ? sp.next : undefined));
  const next = typeof sp.next === "string" ? safeNextPath(sp.next, "/onboarding") : undefined;
  const email = typeof sp.email === "string" ? sp.email : undefined;
  // Coming from an invitation: the account must use the invited address.
  const fromInvite = Boolean(next?.startsWith("/invite/") && email);
  return (
    <>
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Create your account</h1>
        <p className="text-sm text-muted-foreground">
          {fromInvite
            ? "Choose a password for your CareRoster account. You'll join your organisation as soon as your email is confirmed."
            : "Setting up a new provider? You'll create your organisation next. Joining a team? Use the invitation link you were sent."}
        </p>
      </div>
      <SignUpForm next={next} defaultEmail={email} lockEmail={fromInvite} />
    </>
  );
}
