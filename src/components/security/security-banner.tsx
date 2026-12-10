"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { verifyWithPasskey } from "@/lib/auth/passkey-client";

/**
 * Shown at the top of the app: a reminder before a passkey deadline, and a
 * "confirm it's you" prompt when sensitive changes need a fresh passkey check.
 * The database refuses those changes without it; this only explains why.
 */
export function SecurityBanner({ deadline, needsPasskey, stepUp }: { deadline: string | null; needsPasskey: boolean; stepUp: boolean }) {
  const router = useRouter();
  const path = usePathname();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  if (stepUp && isSensitivePath(path)) {
    return (
      <div role="status" className="flex flex-wrap items-center gap-3 border-b bg-muted/60 px-4 py-2 text-sm sm:px-6">
        <KeyRound className="size-4 shrink-0" aria-hidden />
        <span className="flex-1">Changes to users, roles, settings, imports, audit and document review need you to confirm it&apos;s you with your passkey.</span>
        {error && <span className="text-destructive">{error}</span>}
        <Button
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            setError(undefined);
            const r = await verifyWithPasskey();
            setBusy(false);
            if (!r.ok) return setError(r.message);
            router.refresh();
          }}
        >
          {busy && <Loader2 className="size-4 animate-spin" aria-hidden />} Confirm with passkey
        </Button>
      </div>
    );
  }
  if (needsPasskey && deadline) {
    const date = new Date(deadline).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" });
    return (
      <div role="status" className="flex flex-wrap items-center gap-3 border-b bg-amber-50 px-4 py-2 text-sm text-amber-950 dark:bg-amber-950/30 dark:text-amber-100 sm:px-6">
        <KeyRound className="size-4 shrink-0" aria-hidden />
        <span className="flex-1">Set up a passkey before {date}. After that date you&apos;ll need it to sign in.</span>
        <Button size="sm" variant="outline" asChild>
          <Link href="/account/security">Set up a passkey</Link>
        </Button>
      </div>
    );
  }
  return null;
}

/** Pages where high-impact changes happen (users, roles, settings, imports, document review). */
export function isSensitivePath(path: string | null) {
  if (!path) return false;
  return path.startsWith("/settings") || path.startsWith("/documents") || /^\/employees\/[^/]+\/documents/.test(path);
}
