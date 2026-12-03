"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { markAllNotificationsRead, markNotificationRead } from "./actions";

export function NotificationItem({
  id,
  title,
  body,
  when,
  unread,
  href,
}: {
  id: string;
  title: string;
  body: string | null;
  when: string;
  unread: boolean;
  href: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const open = () =>
    start(async () => {
      if (unread) await markNotificationRead(id);
      if (href) router.push(href);
    });
  return (
    <li>
      <button
        type="button"
        onClick={open}
        disabled={pending}
        className={cn(
          "flex w-full items-start gap-3 rounded-xl border p-4 text-left text-sm transition-colors hover:bg-muted/40",
          unread ? "bg-card" : "bg-transparent text-muted-foreground",
        )}
      >
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", unread ? "bg-primary" : "bg-transparent")} aria-label={unread ? "Unread" : undefined} />
        <span className="grid flex-1 gap-0.5">
          <span className={cn(unread && "font-semibold text-foreground")}>{title}</span>
          {body && <span className="text-muted-foreground">{body}</span>}
          <span className="text-xs text-muted-foreground">{when}</span>
        </span>
      </button>
    </li>
  );
}

export function MarkAllRead() {
  const [pending, start] = useTransition();
  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await markAllNotificationsRead();
          if (r.error) toast.error(r.error);
        })
      }
    >
      <CheckCheck /> Mark all as read
    </Button>
  );
}
