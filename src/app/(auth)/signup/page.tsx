import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { SignUpForm } from "../auth-forms";

export const metadata: Metadata = { title: "Create account" };

export default function SignUpPage({ searchParams }: PageProps<"/signup">) {
  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Create your account</h1>
        <p className="text-sm text-muted-foreground">
          Setting up a new provider? You&apos;ll create your organisation next. Joining a team? Use the invitation link you
          were sent.
        </p>
      </div>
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
  return (
    <SignUpForm
      next={typeof sp.next === "string" ? sp.next : undefined}
      defaultEmail={typeof sp.email === "string" ? sp.email : undefined}
    />
  );
}
