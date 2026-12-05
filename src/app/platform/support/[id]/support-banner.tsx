"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { LifeBuoy } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { endSupportSession } from "../../actions";
import type { SupportSessionRow } from "../sessions-table";

/**
 * Always visible while a support session is open: whose data this is, what
 * kind of access, and how long is left. Turns into an "ended" notice when time
 * runs out (the database refuses further reads at that moment anyway).
 */
export function SupportBanner({ session }: { session: SupportSessionRow }) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  const [pending, start] = useTransition();
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => window.clearInterval(t);
  }, []);
  const ends = session.expires_at ? new Date(session.expires_at).getTime() : now;
  const left = Math.max(0, Math.round((ends - now) / 60_000));
  const expired = ends <= now;
  return (
    <div
      role="status"
      className="sticky top-[6.5rem] z-10 mb-6 flex flex-wrap items-center gap-3 rounded-lg border-2 border-warning bg-warning/15 px-4 py-3 text-sm"
    >
      <LifeBuoy className="size-5 shrink-0" aria-hidden />
      <p className="flex-1">
        <strong>Support session in {session.organisation}</strong> · {session.scope === "write" ? "can make changes" : "read-only"} ·{" "}
        {expired ? "ended (time limit reached)" : `${left} minute${left === 1 ? "" : "s"} left`}. Everything you open is recorded and visible to the organisation.
      </p>
      <Button
        size="sm"
        variant="outline"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await endSupportSession(session.id, "Finished");
            if (r.ok) {
              toast.success("Session ended");
              router.push(`/platform/organisations/${session.organisation_id}`);
            } else toast.error(r.error ?? "Couldn't end the session");
          })
        }
      >
        End session
      </Button>
    </div>
  );
}
