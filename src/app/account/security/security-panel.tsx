"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { KeyRound, Laptop, Loader2, LogOut, Plus, Smartphone, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type { SecurityStatus } from "@/lib/auth/assurance";
import { addPasskey, defaultPasskeyName, passkeysSupported, removeFactor, verifyWithPasskey } from "@/lib/auth/passkey-client";
import { signOutOtherDevices } from "./actions";

export type Overview = {
  factors: { id: string; type: string; name: string | null; status: string; created_at: string; last_used: string | null }[];
  sessions: { id: string; created_at: string; last_active: string | null; device: string; aal: string; current: boolean }[];
  events: { kind: string; at: string }[];
  recoveries: { at: string; status: "open" | "completed" | "expired" }[];
};

const EVENT_LABELS: Record<string, string> = {
  password_changed: "Password changed",
  passkey_added: "Passkey added",
  passkey_removed: "Passkey removed",
  other_sessions_ended: "Other devices signed out",
  passkey_recovery: "Passkey reset by an administrator",
};

/** Formats in the viewer's own time zone after hydration (avoids a server/browser mismatch). */
function When({ value }: { value: string | null }) {
  const [text, setText] = useState<string>("");
  useEffect(() => {
    if (!value) return;
    const t = new Intl.DateTimeFormat("en-AU", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser-only formatting
    setText(t);
  }, [value]);
  if (!value) return <>—</>;
  return <time dateTime={value}>{text || value.slice(0, 10)}</time>;
}

function deviceLabel(ua: string) {
  if (!ua) return "Unknown device";
  const os = /iPhone|iPad/.test(ua) ? "iPhone or iPad" : /Android/.test(ua) ? "Android" : /Mac OS X/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows" : /Linux/.test(ua) ? "Linux" : "Device";
  const browser = /Edg\//.test(ua) ? "Edge" : /Firefox\//.test(ua) ? "Firefox" : /Chrome\//.test(ua) ? "Chrome" : /Safari\//.test(ua) ? "Safari" : "browser";
  return `${browser} on ${os}`;
}

async function record(kind: "passkey_added" | "passkey_removed") {
  const { createClient } = await import("@/lib/supabase/client");
  await createClient().rpc("record_account_security_event", { p_kind: kind });
}

export function SecurityPanel({
  email,
  overview,
  status,
  recentPasskey,
  needsVerifyFirst,
}: {
  email: string;
  overview: Overview;
  status: SecurityStatus;
  recentPasskey: boolean;
  needsVerifyFirst: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const [pendingSignOut, startSignOut] = useTransition();
  const [supported, setSupported] = useState(true);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- browser capability check
    setSupported(passkeysSupported());
    setName((n) => n || defaultPasskeyName());
  }, []);

  const passkeys = overview.factors.filter((f) => f.type === "webauthn" && f.status === "verified");
  const totp = overview.factors.filter((f) => f.type === "totp" && f.status === "verified");
  const openRecovery = overview.recoveries.find((r) => r.status === "open");
  const deadline = status.deadline ? new Date(status.deadline) : null;

  async function add(e: React.FormEvent) {
    e.preventDefault();
    const friendly = name.trim().slice(0, 60) || defaultPasskeyName();
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    const r = await addPasskey(friendly);
    if (r.ok) await record("passkey_added").catch(() => undefined);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setNotice("Passkey added. Next time you sign in, you'll confirm with it after your password.");
    router.refresh();
  }

  async function remove(id: string) {
    setBusy(true);
    setError(undefined);
    setNotice(undefined);
    // Removing a passkey needs a fresh check with a passkey.
    if (!recentPasskey) {
      const v = await verifyWithPasskey();
      if (!v.ok) {
        setBusy(false);
        return setError(v.message);
      }
    }
    const r = await removeFactor(id);
    if (r.ok) await record("passkey_removed").catch(() => undefined);
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setNotice("Passkey removed.");
    router.refresh();
  }

  return (
    <div className="grid gap-6">
      <div className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">Sign-in and security</h1>
        <p className="text-sm text-muted-foreground">Signed in as {email}</p>
      </div>

      {openRecovery && (
        <p role="status" className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100">
          An administrator reset your passkey on <When value={openRecovery.at} />. Add a new passkey below to finish. If you didn&apos;t ask for this, tell your
          administrator straight away.
        </p>
      )}

      {status.required_now && passkeys.length === 0 && (
        <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          Your organisation requires a passkey. Add one below to keep using CareRoster.
        </p>
      )}
      {!status.required_now && deadline && passkeys.length === 0 && (
        <p role="status" className="rounded-lg border bg-muted/50 p-3 text-sm">
          Your organisation requires a passkey from <When value={status.deadline} />. Set one up now so you aren&apos;t interrupted.
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <KeyRound className="size-4" aria-hidden /> Passkeys
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 text-sm">
          <p className="text-muted-foreground">
            You sign in with your password, then confirm with a passkey. A passkey lives on your phone, computer or security key and is unlocked with Face ID,
            Touch ID, Windows Hello, your device PIN or the key&apos;s own PIN. Your fingerprint, face and PIN stay on your device; CareRoster only stores a public
            key that can&apos;t be used to sign in by itself.
          </p>

          {passkeys.length > 0 ? (
            <ul className="grid gap-2">
              {passkeys.map((p) => (
                <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
                  <KeyRound className="size-4 text-muted-foreground" aria-hidden />
                  <div className="grid min-w-0 flex-1">
                    <span className="font-medium">{p.name || "Passkey"}</span>
                    <span className="text-xs text-muted-foreground">
                      Added <When value={p.created_at} /> · Last used <When value={p.last_used} />
                    </span>
                  </div>
                  <ConfirmDialog
                    title="Remove this passkey?"
                    description={
                      passkeys.length === 1
                        ? "It's your only passkey. If your organisation requires one, you'll need to add a new passkey before you can continue."
                        : "You won't be able to sign in with it any more."
                    }
                    confirmLabel="Remove"
                    destructive
                    onConfirm={() => remove(p.id)}
                    trigger={
                      <Button variant="ghost" size="sm" disabled={busy} aria-label={`Remove passkey ${p.name || ""}`.trim()}>
                        <Trash2 className="size-4" aria-hidden /> Remove
                      </Button>
                    }
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p>You don&apos;t have a passkey yet.</p>
          )}

          {needsVerifyFirst ? (
            <p>
              <Link href="/verify?next=%2Faccount%2Fsecurity" className="font-medium text-primary hover:underline">
                Verify it&apos;s you
              </Link>{" "}
              before adding a passkey.
            </p>
          ) : supported ? (
            <form onSubmit={add} className="grid gap-3 rounded-lg border border-dashed p-3 sm:grid-cols-[1fr_auto] sm:items-end">
              <FormField id="passkey-name" label="Name for this passkey" hint="So you can tell your devices apart, e.g. Work laptop.">
                <Input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
              </FormField>
              <Button type="submit" className="min-h-11" disabled={busy}>
                {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Plus className="size-4" aria-hidden />}
                Add a passkey
              </Button>
            </form>
          ) : (
            <p className="text-destructive">This browser can&apos;t create passkeys. Use an up-to-date Chrome, Edge, Safari or Firefox.</p>
          )}
          <p className="text-xs text-muted-foreground">Tip: add a second passkey on another device (or a security key) so losing one device doesn&apos;t lock you out.</p>

          {totp.length > 0 && (
            <p className="text-xs text-muted-foreground">
              You also have an authenticator app set up. It works as a backup until your organisation&apos;s passkey date; after that you&apos;ll need a passkey.
            </p>
          )}

          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Laptop className="size-4" aria-hidden /> Where you&apos;re signed in
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 text-sm">
          <ul className="grid gap-2">
            {overview.sessions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-3 rounded-lg border p-3">
                {/iPhone|Android/.test(s.device) ? <Smartphone className="size-4 text-muted-foreground" aria-hidden /> : <Laptop className="size-4 text-muted-foreground" aria-hidden />}
                <div className="grid min-w-0 flex-1">
                  <span className="font-medium">
                    {deviceLabel(s.device)} {s.current && <Badge variant="secondary">This device</Badge>}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Signed in <When value={s.created_at} /> · Last active <When value={s.last_active} />
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <Button
            variant="outline"
            className="min-h-11 justify-self-start"
            disabled={pendingSignOut || overview.sessions.length < 2}
            onClick={() =>
              startSignOut(async () => {
                const r = await signOutOtherDevices();
                setNotice(r.message);
                setError(r.error);
                router.refresh();
              })
            }
          >
            <LogOut className="size-4" aria-hidden /> Sign out other devices
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Recent security activity</CardTitle>
        </CardHeader>
        <CardContent className="text-sm">
          {overview.events.length === 0 ? (
            <p className="text-muted-foreground">Nothing recorded yet.</p>
          ) : (
            <ul className="grid gap-1">
              {overview.events.map((e, i) => (
                <li key={`${e.kind}-${e.at}-${i}`} className="flex justify-between gap-3">
                  <span>{EVENT_LABELS[e.kind] ?? e.kind}</span>
                  <span className="text-muted-foreground">
                    <When value={e.at} />
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-3 text-xs text-muted-foreground">
            Lost a device or see something you don&apos;t recognise? Change your password, sign out other devices, and tell your organisation&apos;s administrator.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
