"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Bell } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createClient } from "@/lib/supabase/client";

/**
 * Unread badge that updates live. Supabase Realtime applies the
 * notifications table's RLS, so only the user's own rows are delivered.
 */
export function NotificationBell({ userId, organisationId, initialCount }: { userId: string; organisationId: string; initialCount: number }) {
  const router = useRouter();
  const [extra, setExtra] = useState(0);
  const [base, setBase] = useState(initialCount);
  // Reset live additions when the server sends a fresh count (e.g. after marking read).
  if (base !== initialCount) {
    setBase(initialCount);
    setExtra(0);
  }
  const count = initialCount + extra;

  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`notifications:${userId}`)
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "notifications", filter: `recipient_user_id=eq.${userId}` },
        (payload) => {
          const n = payload.new as { organisation_id: string; title: string; body: string | null };
          if (n.organisation_id !== organisationId) return;
          setExtra((x) => x + 1);
          toast(n.title, { description: n.body ?? undefined, action: { label: "View", onClick: () => router.push("/notifications") } });
          router.refresh();
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId, organisationId, router]);

  return (
    <Button asChild variant="ghost" size="icon" className="relative">
      <Link href="/notifications" aria-label={`Notifications, ${count} unread`} title="Notifications">
        <Bell />
        {count > 0 && (
          <span className="absolute top-1 right-1 grid min-w-4 place-items-center rounded-full bg-destructive px-1 text-[10px] leading-4 font-semibold text-white">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </Link>
    </Button>
  );
}
