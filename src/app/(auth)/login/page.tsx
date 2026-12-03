import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { SignInForm } from "../auth-forms";

export const metadata: Metadata = { title: "Sign in" };

export default function LoginPage({ searchParams }: PageProps<"/login">) {
  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
        <p className="text-sm text-muted-foreground">Welcome back to CareRoster.</p>
      </div>
      <Suspense fallback={<div className="h-64" />}>
        <LoginForm searchParams={searchParams} />
      </Suspense>
      <p className="text-center text-sm text-muted-foreground">
        New provider?{" "}
        <Link href="/signup" className="font-medium text-primary hover:underline">
          Create an account
        </Link>
      </p>
    </div>
  );
}

async function LoginForm({ searchParams }: { searchParams: PageProps<"/login">["searchParams"] }) {
  const sp = await searchParams;
  const next = typeof sp.next === "string" ? sp.next : undefined;
  const notice = sp.error === "link_expired" ? "That link has expired or was already used. Please try again." : undefined;
  return <SignInForm next={next} notice={notice} />;
}
