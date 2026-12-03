"use client";

import { useTransition } from "react";
import Link from "next/link";
import { Check, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { reviewLeave } from "./actions";

type Request = { id: string; employeeId: string; name: string; from: string; to: string; reason: string | null };

export function LeaveReview({ requests }: { requests: Request[] }) {
  const [pending, start] = useTransition();
  const review = (id: string, approve: boolean) =>
    start(async () => {
      const r = await reviewLeave(id, approve);
      if (r.error) toast.error(r.error);
      else toast.success(approve ? "Leave approved" : "Leave declined");
    });
  return (
    <ul className="grid gap-2">
      {requests.map((r) => (
        <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm">
          <div className="grid gap-0.5">
            <Link href={`/employees/${r.employeeId}`} className="font-medium text-primary hover:underline">
              {r.name}
            </Link>
            <span className="text-muted-foreground">
              {r.from}
              {r.to !== r.from && ` – ${r.to}`}
              {r.reason && ` · ${r.reason}`}
            </span>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={pending} onClick={() => review(r.id, false)}>
              <X /> Decline
            </Button>
            <Button size="sm" disabled={pending} onClick={() => review(r.id, true)}>
              <Check /> Approve
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}
