import type { Metadata } from "next";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { PauseCircle } from "lucide-react";
import { getSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/format";
import { SignOutButton } from "./sign-out-button";

export const metadata: Metadata = { title: "Organisation suspended" };

export default function SuspendedPage() {
  return (
    <main className="grid min-h-svh place-items-center p-6">
      <Suspense>
        <Notice />
      </Suspense>
    </main>
  );
}

async function Notice() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.active) redirect("/dashboard");
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_suspended_organisations");
  const orgs = (data ?? []) as { organisation_id: string; name: string; suspended_at: string | null }[];
  if (orgs.length === 0) redirect("/onboarding");
  return (
    <div className="grid max-w-md gap-4 text-center">
      <PauseCircle className="mx-auto size-10 text-muted-foreground" aria-hidden />
      <h1 className="text-2xl font-semibold">Access paused</h1>
      <p className="text-muted-foreground">
        {orgs.map((o) => o.name).join(", ")} {orgs.length === 1 ? "has" : "have"} been suspended on CareRoster
        {orgs[0]?.suspended_at ? ` since ${formatDate(orgs[0].suspended_at)}` : ""}. Your information hasn&apos;t been deleted. Please contact your
        organisation&apos;s administrator or CareRoster support.
      </p>
      <SignOutButton />
    </div>
  );
}
