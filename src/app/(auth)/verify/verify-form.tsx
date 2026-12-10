"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { SignOutButton } from "@/app/suspended/sign-out-button";
import { listFactors, passkeysSupported, verifyWithPasskey } from "@/lib/auth/passkey-client";

export function VerifyForm({ next, hasPasskey, allowTotp }: { next: string; hasPasskey: boolean; allowTotp: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [code, setCode] = useState("");

  function finish() {
    router.replace(next);
    router.refresh();
  }

  async function withPasskey() {
    setBusy(true);
    setError(undefined);
    const r = await verifyWithPasskey();
    setBusy(false);
    if (!r.ok) return setError(r.message);
    finish();
  }

  async function withCode(e: React.FormEvent) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code)) return setError("Enter the 6-digit code from your authenticator app.");
    setBusy(true);
    setError(undefined);
    const { createClient } = await import("@/lib/supabase/client");
    const supabase = createClient();
    const factors = await listFactors().catch(() => null);
    const factorId = factors?.totp[0]?.id;
    const { error: verifyError } = factorId ? await supabase.auth.mfa.challengeAndVerify({ factorId, code }) : { error: new Error("none") };
    setBusy(false);
    if (verifyError) {
      setCode("");
      return setError("That code didn't work. Codes change every 30 seconds; enter the current one.");
    }
    finish();
  }

  return (
    <div className="grid gap-5">
      {hasPasskey && (
        <div className="grid gap-2">
          <Button className="min-h-11" onClick={withPasskey} disabled={busy || !passkeysSupported()}>
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <KeyRound className="size-4" aria-hidden />}
            Use my passkey
          </Button>
          <p className="text-xs text-muted-foreground">
            Your device will ask for your fingerprint, face, PIN or security key. That check happens on your device; CareRoster never receives it.
          </p>
          {!passkeysSupported() && <p className="text-sm text-destructive">This browser can&apos;t use passkeys. Try an up-to-date Chrome, Edge, Safari or Firefox.</p>}
        </div>
      )}

      {allowTotp && (
        <form onSubmit={withCode} className="grid gap-3 border-t pt-4">
          <FormField id="code" label="Or enter a code from your authenticator app">
            <Input inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))} />
          </FormField>
          <Button type="submit" variant="outline" className="min-h-11" disabled={busy}>
            Verify code
          </Button>
        </form>
      )}

      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}

      <div className="grid gap-2 border-t pt-4 text-sm text-muted-foreground">
        <p>
          Lost your device? Ask your organisation&apos;s administrator to reset your passkey. They can&apos;t see your password or passkey; a reset ends all your sessions
          so you can add a new one.
        </p>
        {!hasPasskey && (
          <Link href="/account/security" className="font-medium text-primary hover:underline">
            Set up a passkey
          </Link>
        )}
        <SignOutButton />
      </div>
    </div>
  );
}
