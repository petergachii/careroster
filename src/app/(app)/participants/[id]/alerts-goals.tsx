"use client";

import { useActionState, useState, useTransition } from "react";
import { Plus } from "lucide-react";
import { toast } from "sonner";
import { FormFeedback, SubmitButton, fieldError } from "@/components/form-bits";
import { ParticipantAlerts, type ParticipantAlert } from "@/components/participant-alerts";
import { StatusBadge } from "@/components/status-badge";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ALERT_SEVERITIES, label, type GoalStatus } from "@/lib/domain";
import { addAlert, addGoal, setAlertActive, setGoalStatus } from "../actions";

export function AlertsPanel({ participantId, alerts, canEdit }: { participantId: string; alerts: (ParticipantAlert & { active: boolean })[]; canEdit: boolean }) {
  const [adding, setAdding] = useState(false);
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof addAlert>> | undefined, fd: FormData) => {
    const r = await addAlert(participantId, prev, fd);
    if (r.ok) setAdding(false);
    return r;
  }, undefined);
  const [busy, start] = useTransition();
  const active = alerts.filter((a) => a.active);
  const inactive = alerts.filter((a) => !a.active);

  return (
    <div className="grid gap-4">
      {active.length ? (
        <div className="grid gap-2">
          <ParticipantAlerts alerts={active} />
          {canEdit && (
            <div className="flex flex-wrap gap-2">
              {active.map((a) => (
                <Button
                  key={a.id}
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    start(async () => {
                      const r = await setAlertActive(participantId, a.id, false);
                      if (r.error) toast.error(r.error);
                    })
                  }
                >
                  Remove “{a.title}”
                </Button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No alerts. Alerts are pinned to the top of every confirmed shift for this participant.</p>
      )}
      {inactive.length > 0 && <p className="text-xs text-muted-foreground">{inactive.length} removed alert{inactive.length > 1 ? "s" : ""} kept in history.</p>}
      {canEdit &&
        (adding ? (
          <form action={action} className="grid gap-3 rounded-lg border p-3">
            <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
              <FormField id="alert-severity" label="Level" error={fieldError(state, "severity")}>
                <NativeSelect name="severity" defaultValue="warning">
                  {ALERT_SEVERITIES.map((s) => (
                    <option key={s} value={s}>
                      {label(s)}
                    </option>
                  ))}
                </NativeSelect>
              </FormField>
              <FormField id="alert-title" label="Alert" error={fieldError(state, "title")}>
                <Input name="title" placeholder="e.g. Severe nut allergy — EpiPen in blue bag" />
              </FormField>
            </div>
            <FormField id="alert-body" label="Details" hint="What the worker must do. Keep it short and practical." error={fieldError(state, "body")}>
              <Textarea name="body" rows={2} />
            </FormField>
            <FormFeedback state={state?.error ? state : undefined} />
            <div className="flex gap-2">
              <SubmitButton pending={pending} size="sm">
                Add alert
              </SubmitButton>
              <Button type="button" variant="ghost" size="sm" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setAdding(true)}>
            <Plus /> Add alert
          </Button>
        ))}
    </div>
  );
}

type Goal = { id: string; goal: string; details: string | null; status: GoalStatus };

export function GoalsPanel({ participantId, goals, canEdit }: { participantId: string; goals: Goal[]; canEdit: boolean }) {
  const [adding, setAdding] = useState(false);
  const [state, action, pending] = useActionState(async (prev: Awaited<ReturnType<typeof addGoal>> | undefined, fd: FormData) => {
    const r = await addGoal(participantId, prev, fd);
    if (r.ok) setAdding(false);
    return r;
  }, undefined);
  const [busy, start] = useTransition();
  const change = (g: Goal, status: GoalStatus) =>
    start(async () => {
      const r = await setGoalStatus(participantId, g.id, status);
      if (r.error) toast.error(r.error);
    });

  return (
    <div className="grid gap-4">
      {goals.length ? (
        <ul className="grid gap-3">
          {goals.map((g) => (
            <li key={g.id} className="grid gap-1 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className={g.status === "active" ? "font-medium" : "font-medium text-muted-foreground line-through"}>{g.goal}</span>
                {g.status !== "active" && <StatusBadge tone="neutral">{label(g.status)}</StatusBadge>}
              </div>
              {g.details && <p className="whitespace-pre-wrap text-muted-foreground">{g.details}</p>}
              {canEdit && (
                <div className="flex gap-1">
                  {g.status === "active" ? (
                    <>
                      <Button variant="ghost" size="sm" disabled={busy} onClick={() => change(g, "achieved")}>
                        Mark achieved
                      </Button>
                      <Button variant="ghost" size="sm" disabled={busy} onClick={() => change(g, "discontinued")}>
                        Discontinue
                      </Button>
                    </>
                  ) : (
                    <Button variant="ghost" size="sm" disabled={busy} onClick={() => change(g, "active")}>
                      Reactivate
                    </Button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">No goals recorded. Workers see active goals on confirmed shifts and will link progress notes to them.</p>
      )}
      {canEdit &&
        (adding ? (
          <form action={action} className="grid gap-3 rounded-lg border p-3">
            <FormField id="goal-goal" label="Goal" hint="In the participant's words where possible." error={fieldError(state, "goal")}>
              <Input name="goal" placeholder="e.g. Catch the bus to the library on my own" />
            </FormField>
            <FormField id="goal-details" label="How workers can support it" error={fieldError(state, "details")}>
              <Textarea name="details" rows={2} />
            </FormField>
            <FormFeedback state={state?.error ? state : undefined} />
            <div className="flex gap-2">
              <SubmitButton pending={pending} size="sm">
                Add goal
              </SubmitButton>
              <Button type="button" variant="ghost" size="sm" onClick={() => setAdding(false)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="outline" size="sm" className="justify-self-start" onClick={() => setAdding(true)}>
            <Plus /> Add goal
          </Button>
        ))}
    </div>
  );
}
