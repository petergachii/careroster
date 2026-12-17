import type { Metadata } from "next";
import { Bell } from "lucide-react";
import { requireOrgSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { formatDateTime } from "@/lib/format";
import { notificationHref } from "@/lib/notifications";
import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { MarkAllRead, NotificationItem } from "./items";

export const metadata: Metadata = { title: "Notifications" };

export default async function NotificationsPage() {
  const session = await requireOrgSession();
  const { organisationId, timezone } = session.active;
  const supabase = await createClient();
  const { data } = await supabase
    .from("notifications")
    .select("id, type, title, body, entity_type, entity_id, read_at, created_at, priority, acknowledged_at, vacancy_id, shift_vacancies(status)")
    .eq("organisation_id", organisationId)
    .order("created_at", { ascending: false })
    .limit(100);
  const rows = data ?? [];
  const unread = rows.filter((n) => !n.read_at).length;

  return (
    <>
      <PageHeader
        title="Notifications"
        description={unread ? `${unread} unread` : "You're all caught up."}
        crumbs={[{ label: "Notifications" }]}
        actions={unread > 0 && <MarkAllRead />}
      />
      {rows.length === 0 ? (
        <EmptyState icon={Bell} title="No notifications yet" description="Shift offers, changes and responses will appear here." />
      ) : (
        <ul className="grid gap-2">
          {rows.map((n) => (
            <NotificationItem
              key={n.id}
              id={n.id}
              title={n.title}
              body={n.body}
              when={formatDateTime(n.created_at, timezone)}
              unread={!n.read_at}
              href={n.vacancy_id ? "/roster/vacancies" : notificationHref(n, session.active)}
              priority={n.priority}
              acknowledgeVacancyId={
                n.vacancy_id && !n.acknowledged_at && n.type !== "vacancy_resolved" && (n.shift_vacancies as { status?: string } | null)?.status === "open" ? n.vacancy_id : null
              }
            />
          ))}
        </ul>
      )}
      <p className="mt-6 text-xs text-muted-foreground">Showing the latest 100. Email and SMS notifications are not available yet.</p>
    </>
  );
}
