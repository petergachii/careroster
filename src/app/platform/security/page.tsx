import type { Metadata } from "next";
import { requirePlatform, atLeast } from "@/lib/platform";
import { createClient } from "@/lib/supabase/server";
import { PageHeader } from "@/components/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { PlatformPasskeyForm, PlatformResetForm } from "./forms";

export const metadata: Metadata = { title: "Sign-in security" };

export default async function PlatformSecurityPage() {
  const access = await requirePlatform();
  const supabase = await createClient();
  const { data } = await supabase.rpc("platform_security_settings");
  const s = (data ?? { passkey_from: null, step_up_minutes: 15 }) as { passkey_from: string | null; step_up_minutes: number };
  const superadmin = atLeast(access.role, "platform_superadmin");
  return (
    <>
      <PageHeader
        title="Sign-in security"
        description="Platform staff confirm with an authenticator app today. Set the date from which platform administration needs a passkey, and how long a passkey check lasts before high-impact changes ask again (for everyone)."
      />
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Passkeys for platform staff</CardTitle>
          </CardHeader>
          <CardContent>
            <PlatformPasskeyForm date={s.passkey_from ? s.passkey_from.slice(0, 10) : ""} minutes={s.step_up_minutes} canEdit={superadmin} />
          </CardContent>
        </Card>
        {superadmin && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Reset someone&apos;s passkey</CardTitle>
            </CardHeader>
            <CardContent>
              <PlatformResetForm />
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}
