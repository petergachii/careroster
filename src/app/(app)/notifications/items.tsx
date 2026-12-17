"use client";

import { useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { markAllNotificationsRead, markNotificationRead } from "./actions";
import { acknowledgeVacancy } from "../roster/vacancy-actions";

export function NotificationItem({
  id,
  title,
  body,
  when,
  unread,
  href,
  priority = "normal",
  acknowledgeVacancyId = null,
}: {
  id: string;
  title: string;
  body: string | null;
  when: string;
  unread: boolean;
  href: string | null;
  priority?: string;
  /** An open vacancy this person hasn't acknowledged: offer "I'm handling this". */
  acknowledgeVacancyId?: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const open = () =>
    start(async () => {
      if (unread) await markNotificationRead(id);
      if (href) router.push(href);
    });
  const urgent = priority === "critical";
  const high = priority === "high";
  return (
    <li className="grid gap-2">
      <button
        type="button"
        onClick={open}
        disabled={pending}
        className={cn(
          "flex w-full items-start gap-3 rounded-xl border p-4 text-left text-sm transition-colors hover:bg-muted/40",
          unread ? "bg-card" : "bg-transparent text-muted-foreground",
          unread && urgent && "border-red-300 dark:border-red-900",
        )}
      >
        <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", unread ? "bg-primary" : "bg-transparent")} aria-label={unread ? "Unread" : undefined} />
        <span className="grid flex-1 gap-0.5">
          <span className={cn("flex flex-wrap items-center gap-2", unread && "font-semibold text-foreground")}>
            {(urgent || high) && (
              <span
                className={cn(
                  "rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase",
                  urgent ? "bg-red-600 text-white" : "bg-amber-200 text-amber-950 dark:bg-amber-800 dark:text-amber-50",
                )}
              >
                {urgent ? "Urgent" : "High"}
              </span>
            )}
            {title}
          </span>
          {body && <span className="text-muted-foreground">{body}</span>}
          <span className="text-xs text-muted-foreground">{when}</span>
        </span>
      </button>
      {acknowledgeVacancyId && (
        <Button
          size="sm"
          className="justify-self-start"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await acknowledgeVacancy(acknowledgeVacancyId);
              if (r.error) toast.error(r.error);
              else {
                toast.success("Marked as yours. Alerts have stopped.");
                router.refresh();
              }
            })
          }
        >
          I&apos;m handling this
        </Button>
      )}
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
