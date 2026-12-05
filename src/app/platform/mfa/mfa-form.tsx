"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";

type Stage =
  | { kind: "loading" }
  | { kind: "enrol"; factorId: string; qr: string; secret: string }
  | { kind: "verify"; factorId: string }
  | { kind: "error"; message: string };

async function client() {
  const { createClient } = await import("@/lib/supabase/client");
  return createClient();
}

/**
 * First time: set up an authenticator (QR code plus the secret to type in).
 * After that: enter the current 6-digit code. A verified code upgrades this
 * session to MFA level 2, which the database requires for platform functions.
 */
export function MfaForm() {
  const router = useRouter();
  const [stage, setStage] = useState<Stage>({ kind: "loading" });
  const [code, setCode] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const supabase = await client();
      const { data, error: listError } = await supabase.auth.mfa.listFactors();
      if (cancelled) return;
      if (listError) return setStage({ kind: "error", message: "Couldn't check your authenticator. Refresh and try again." });
      const verified = data.totp.find((f) => f.status === "verified");
      if (verified) return setStage({ kind: "verify", factorId: verified.id });
      // Clear half-finished set-ups, then start a new one.
      for (const f of data.all.filter((f) => f.factor_type === "totp" && f.status !== "verified")) {
        await supabase.auth.mfa.unenroll({ factorId: f.id });
      }
      const { data: enrolled, error: enrolError } = await supabase.auth.mfa.enroll({ factorType: "totp", friendlyName: "CareRoster platform" });
      if (cancelled) return;
      if (enrolError || !enrolled) {
        return setStage({
          kind: "error",
          message: "Authenticator set-up isn't available. Check that TOTP multi-factor authentication is turned on for this Supabase project.",
        });
      }
      setStage({ kind: "enrol", factorId: enrolled.id, qr: enrolled.totp.qr_code, secret: enrolled.totp.secret });
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (stage.kind !== "enrol" && stage.kind !== "verify") return;
    if (!/^\d{6}$/.test(code)) return setError("Enter the 6-digit code from your app.");
    setBusy(true);
    setError(undefined);
    const supabase = await client();
    const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId: stage.factorId, code });
    setBusy(false);
    if (verifyError) {
      setCode("");
      return setError("That code didn't work. Codes change every 30 seconds; enter the current one.");
    }
    router.replace("/platform");
    router.refresh();
  }

  if (stage.kind === "loading")
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 motion-safe:animate-spin" aria-hidden /> Checking your authenticator…
      </p>
    );
  if (stage.kind === "error") return <p className="text-sm text-destructive">{stage.message}</p>;

  return (
    <form onSubmit={submit} className="grid gap-4 rounded-xl border bg-card p-5" noValidate>
      {stage.kind === "enrol" && (
        <div className="grid gap-3 text-sm">
          <p>Scan this code with your authenticator app, then enter the 6-digit code it shows.</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- Supabase returns an SVG data URL */}
          <img src={stage.qr} alt="QR code for setting up your authenticator app" className="size-48 justify-self-center rounded-md border bg-white p-2" />
          <p className="text-muted-foreground">
            Can&apos;t scan? Enter this key instead: <code className="rounded bg-muted px-1.5 py-0.5 break-all">{stage.secret}</code>
          </p>
        </div>
      )}
      <FormField id="mfa-code" label="6-digit code" required error={error}>
        <Input
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          inputMode="numeric"
          autoComplete="one-time-code"
          className="text-center text-lg tracking-[0.4em]"
        />
      </FormField>
      <Button type="submit" disabled={busy || code.length !== 6} className="min-h-11">
        {busy ? "Checking…" : stage.kind === "enrol" ? "Turn on and continue" : "Verify"}
      </Button>
    </form>
  );
}
