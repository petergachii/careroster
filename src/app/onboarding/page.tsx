import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CalendarHeart } from "lucide-react";
import { getSession } from "@/lib/auth/session";
import { OnboardingForm } from "./onboarding-form";

export const metadata: Metadata = { title: "Set up your organisation" };

export default function OnboardingPage() {
  return (
    <div className="mx-auto w-full max-w-2xl px-6 py-12">
      <div className="mb-8 flex items-center gap-2 font-semibold text-primary">
        <CalendarHeart className="size-5" aria-hidden /> CareRoster
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">Set up your organisation</h1>
      <p className="mt-1 mb-8 text-sm text-muted-foreground">
        You&apos;ll be the administrator. Your organisation&apos;s data is kept separate from every other provider.
      </p>
      <Suspense fallback={<div className="h-96 animate-pulse rounded-xl bg-muted" />}>
        <Onboarding />
      </Suspense>
    </div>
  );
}

async function Onboarding() {
  const session = await getSession();
  if (!session) redirect("/login?next=/onboarding");
  if (session.active) redirect("/dashboard");
  return <OnboardingForm defaultEmail={session.email} />;
}
