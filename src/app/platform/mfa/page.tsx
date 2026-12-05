import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { requireSession } from "@/lib/auth/session";
import { getPlatformAccess } from "@/lib/platform";
import { PageHeader } from "@/components/page-header";
import { MfaForm } from "./mfa-form";

export const metadata: Metadata = { title: "Verify it's you" };

export default async function PlatformMfaPage() {
  await requireSession();
  const access = await getPlatformAccess();
  if (!access) notFound();
  if (access.mfaVerified) redirect("/platform");
  return (
    <div className="mx-auto max-w-md">
      <PageHeader
        title="Verify it's you"
        description="Platform administration needs a code from an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password and similar) every time you sign in."
      />
      <MfaForm />
    </div>
  );
}
