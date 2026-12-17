"use client";

import { useEffect, useReducer, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { bellReducer } from "./bell-state";

/**
 * Unread badge that updates live. Supabase Realtime applies the
 * notifications table's RLS, so only the user's own rows are delivered.
 * The Supabase library is loaded after the page is idle, so it isn't part of
 * every page's first download (it was about a quarter of the initial JS).
 */
export function NotificationBell({ userId, organisationId, initialCount }: { userId: string; organisationId: string; initialCount: number }) {
  const router = useRouter();
  const pathname = usePathname();
  const onNotificationsPage = pathname === "/notifications" || pathname.startsWith("/notifications/");
  const [state, dispatch] = useReducer(bellReducer, { extra: 0, ring: 0 });
  const [base, setBase] = useState(initialCount);
  // Reset live additions when the server sends a fresh count (e.g. after marking read).
  if (base !== initialCount) {
    setBase(initialCount);
    dispatch({ type: "server-count" });
  }
  const count = initialCount + state.extra;
  // Read inside the realtime callback without resubscribing on every navigation.
  const onPageRef = useRef(onNotificationsPage);
  useEffect(() => {
    onPageRef.current = onNotificationsPage;
    if (onNotificationsPage) dispatch({ type: "viewed" });
  }, [onNotificationsPage]);

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;
    const start = async () => {
      const { createClient } = await import("@/lib/supabase/client");
      if (cancelled) return;
      const supabase = createClient();
      const channel = supabase
        .channel(`notifications:${userId}`)
        .on(
          "postgres_changes",
          { event: "INSERT", schema: "public", table: "notifications", filter: `recipient_user_id=eq.${userId}` },
          (payload) => {
            const n = payload.new as { organisation_id: string; title: string; body: string | null; priority?: string; vacancy_id?: string | null };
            if (n.organisation_id !== organisationId) return;
            dispatch({ type: "live-insert", onNotificationsPage: onPageRef.current, priority: n.priority });
            const href = n.vacancy_id ? "/roster/vacancies" : "/notifications";
            const show = n.priority === "critical" ? toast.error : n.priority === "high" ? toast.warning : toast;
            // Urgent ones stay until dismissed; they're also on the Cover needed page and in the banner.
            show(n.title, {
              description: n.body ?? undefined,
              duration: n.priority === "critical" ? Infinity : undefined,
              action: { label: "View", onClick: () => router.push(href) },
            });
            router.refresh();
          },
        )
        .subscribe();
      cleanup = () => void supabase.removeChannel(channel);
    };
    const idle = typeof window.requestIdleCallback === "function";
    const handle = idle ? window.requestIdleCallback(() => void start(), { timeout: 3000 }) : window.setTimeout(() => void start(), 1500);
    return () => {
      cancelled = true;
      if (idle) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
      cleanup?.();
    };
  }, [userId, organisationId, router]);

  return (
    <Button asChild variant="ghost" size="icon" className="relative">
      <Link href="/notifications" aria-label={`Notifications, ${count} unread`} title="Notifications">
        {/* Re-keyed for each new arrival so the short swing plays once per notification. */}
        <span key={state.ring} className={state.ring > 0 ? "bell-ring inline-flex" : "inline-flex"} aria-hidden>
          <Bell />
        </span>
        {count > 0 && (
          <span className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] leading-4 font-semibold text-white">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </Link>
    </Button>
  );
}
