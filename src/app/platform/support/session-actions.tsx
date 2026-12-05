"use client";

import { useTransition } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { approveSupportSession, endSupportSession } from "../actions";
import type { SupportSessionRow } from "./sessions-table";

export function SessionActions({ session: s, isSuperadmin }: { session: SupportSessionRow; isSuperadmin: boolean }) {
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok?: boolean; error?: string; message?: string }>) =>
    start(async () => {
      const r = await fn();
      if (r.ok) toast.success(r.message ?? "Done");
      else toast.error(r.error ?? "Something went wrong");
    });
  const open = s.status === "active" || s.status === "pending_approval";
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {s.status === "active" && s.requested_by_me && (
        <Button asChild size="sm">
          <Link href={`/platform/support/${s.id}`}>Open</Link>
        </Button>
      )}
      {s.status === "pending_approval" && isSuperadmin && !s.requested_by_me && (
        <Button size="sm" disabled={pending} onClick={() => run(() => approveSupportSession(s.id))}>
          Approve
        </Button>
      )}
      {open && (s.requested_by_me || isSuperadmin) && (
        <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => endSupportSession(s.id))}>
          End
        </Button>
      )}
    </div>
  );
}
