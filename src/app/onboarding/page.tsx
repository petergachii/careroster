import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CalendarHeart } from "lucide-react";
import { getSession } from "@/lib/auth/session";
import { getMyInvitations } from "@/lib/invitations";
import { OnboardingForm } from "./onboarding-form";

export const metadata: Metadata = { title: "Set up your organisation" };

export default function OnboardingPage({ searchParams }: PageProps<"/onboarding">) {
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
        <Onboarding searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function Onboarding({ searchParams }: { searchParams: PageProps<"/onboarding">["searchParams"] }) {
  const session = await getSession();
  if (!session) redirect("/login?next=/onboarding");
  if (session.active) redirect("/dashboard");
  // Invited staff join the organisation that invited them. Only people with no
  // open invitation (or who chose to start their own) create an organisation.
  const { new: startNew } = await searchParams;
  if (startNew !== "1" && (await getMyInvitations()).length > 0) redirect("/invitations");
  return <OnboardingForm defaultEmail={session.email} />;
}
