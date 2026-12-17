import "server-only";
import { formatInTimeZone } from "date-fns-tz";
import { createClient } from "@/lib/supabase/server";
import { ago, describeVacancyEvent, vacancyWhen } from "@/lib/vacancy-format";
import type { VacancyCardData } from "@/components/vacancy-card";

/** An open or acknowledged vacancy, as the rostering team sees it. No participant details. */
export type VacancyAlert = {
  vacancy_id: string;
  shift_id: string;
  title: string;
  starts_at: string;
  ends_at: string;
  location: string | null;
  cause: "worker_withdrew" | "removed_by_coordinator";
  worker: string | null;
  reason: string | null;
  priority: "critical" | "high";
  status: "open" | "acknowledged";
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  current_tier: number;
  created_at: string;
  i_acknowledged: boolean;
};

/** Vacancies this person can act on (the database applies permission and location scope). */
export async function getOpenVacancies(organisationId: string): Promise<VacancyAlert[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc("my_vacancy_alerts", { p_org: organisationId });
  return (data ?? []) as VacancyAlert[];
}

export type VacancyEvent = { vacancy_id: string; kind: string; tier: number | null; recipients: number | null; created_at: string };

export async function getVacancyEvents(vacancyIds: string[]): Promise<VacancyEvent[]> {
  if (!vacancyIds.length) return [];
  const supabase = await createClient();
  const { data } = await supabase
    .from("vacancy_events")
    .select("vacancy_id, kind, tier, recipients, created_at")
    .in("vacancy_id", vacancyIds)
    .order("id");
  return (data ?? []) as VacancyEvent[];
}

/** Urgent vacancies this person was alerted to and hasn't acknowledged yet (drives the banner). */
export async function unacknowledgedUrgent(organisationId: string, userId: string): Promise<number> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("notifications")
    .select("vacancy_id, shift_vacancies!inner(status)")
    .eq("organisation_id", organisationId)
    .eq("recipient_user_id", userId)
    .eq("priority", "critical")
    .is("acknowledged_at", null)
    .not("vacancy_id", "is", null)
    .eq("shift_vacancies.status", "open");
  return new Set((data ?? []).map((n) => n.vacancy_id)).size;
}

/** Card data for the UI, with a plain-words alert history. */
export function toVacancyCards(alerts: VacancyAlert[], events: VacancyEvent[], timezone: string, now: Date): VacancyCardData[] {
  return alerts.map((a) => ({
    vacancyId: a.vacancy_id,
    shiftId: a.shift_id,
    title: a.title,
    when: vacancyWhen(a.starts_at, a.ends_at, timezone),
    location: a.location,
    worker: a.worker,
    cause: a.cause,
    reason: a.reason,
    priority: a.priority,
    status: a.status,
    acknowledgedBy: a.acknowledged_by,
    acknowledgedAgo: ago(a.acknowledged_at, now),
    openedAgo: ago(a.created_at, now) ?? "",
    timeline: events.filter((e) => e.vacancy_id === a.vacancy_id).map((e) => `${formatInTimeZone(e.created_at, timezone, "h:mm aaa")} · ${describeVacancyEvent(e)}`),
  }));
}
