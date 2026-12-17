import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { can } from "@/lib/auth/permissions";
import { getOpenVacancies, getVacancyEvents, toVacancyCards } from "@/lib/vacancies";
import { PageHeader } from "@/components/page-header";
import { VacancyCard } from "@/components/vacancy-card";

export const metadata: Metadata = { title: "Cover needed" };

export default async function VacanciesPage() {
  const session = await requireOrgSession();
  if (!can(session.active, "shifts.allocate") && !can(session.active, "shifts.view_all")) redirect("/dashboard");
  const { organisationId, timezone } = session.active;
  const alerts = await getOpenVacancies(organisationId);
  const events = await getVacancyEvents(alerts.map((a) => a.vacancy_id));
  const cards = toVacancyCards(alerts, events, timezone, new Date());
  const canClose = can(session.active, "shifts.allocate");
  const urgent = cards.filter((c) => c.priority === "critical");
  const other = cards.filter((c) => c.priority !== "critical");

  return (
    <>
      <PageHeader
        title="Cover needed"
        description="Shifts where a worker can't attend or was removed. Mark one as yours to stop the alerts, then find cover from the shift."
        crumbs={[{ label: "Roster", href: "/roster" }, { label: "Cover needed" }]}
      />
      {cards.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">No shifts need cover right now.</p>
      ) : (
        <div className="grid gap-8">
          {urgent.length > 0 && (
            <section className="grid gap-3" aria-labelledby="urgent">
              <h2 id="urgent" className="font-semibold">
                Urgent: within the next day ({urgent.length})
              </h2>
              {urgent.map((v) => (
                <VacancyCard key={v.vacancyId} v={v} canClose={canClose} />
              ))}
            </section>
          )}
          {other.length > 0 && (
            <section className="grid gap-3" aria-labelledby="later">
              <h2 id="later" className="font-semibold">
                Later ({other.length})
              </h2>
              {other.map((v) => (
                <VacancyCard key={v.vacancyId} v={v} canClose={canClose} />
              ))}
            </section>
          )}
        </div>
      )}
    </>
  );
}
