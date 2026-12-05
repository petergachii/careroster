"use client";

import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import FullCalendar from "@fullcalendar/react";
import dayGridPlugin from "@fullcalendar/daygrid";
import timeGridPlugin from "@fullcalendar/timegrid";
import listPlugin from "@fullcalendar/list";
import interactionPlugin from "@fullcalendar/interaction";
import type { EventContentArg, EventDropArg, EventInput, EventSourceFuncArg } from "@fullcalendar/core";
import type { EventResizeDoneArg } from "@fullcalendar/interaction";
import { TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Input, NativeSelect } from "@/components/ui/input";
import { label, SHIFT_STATUSES, SHIFT_STATUS_COLOR, type ShiftStatus } from "@/lib/domain";
import { rescheduleShift } from "./actions";

type Option = { id: string; name: string };

const subscribe = (cb: () => void) => {
  const m = window.matchMedia("(max-width: 767px)");
  m.addEventListener("change", cb);
  return () => m.removeEventListener("change", cb);
};
const useIsMobile = () =>
  useSyncExternalStore(
    subscribe,
    () => window.matchMedia("(max-width: 767px)").matches,
    () => false,
  );
const useMounted = () =>
  useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );

/** Strip the 'Z' FullCalendar adds in UTC mode: the calendar works in the organisation's wall-clock time. */
const wall = (d: Date | null) => (d ? d.toISOString().slice(0, 19) : "");

export function RosterCalendar({
  employees,
  participants,
  initialDate,
  canEdit,
}: {
  employees: Option[];
  participants: Option[];
  initialDate?: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const mounted = useMounted();
  const isMobile = useIsMobile();
  const calendar = useRef<FullCalendar>(null);
  const [filters, setFilters] = useState({ employee: "", participant: "", status: "", location: "" });

  const fetchEvents = useCallback(
    async (info: EventSourceFuncArg): Promise<EventInput[]> => {
      const params = new URLSearchParams({ start: info.startStr, end: info.endStr, ...filters });
      const res = await fetch(`/roster/events?${params}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Couldn't load shifts");
      return res.json();
    },
    [filters],
  );
  const eventSources = useMemo(() => [{ events: fetchEvents }], [fetchEvents]);

  const move = async (info: EventDropArg | EventResizeDoneArg) => {
    const r = await rescheduleShift(info.event.id, wall(info.event.start), wall(info.event.end));
    if (r.error) {
      info.revert();
      const detail = r.conflicts?.map((c) => c.message).join("; ");
      toast.error(r.conflicts ? "Not moved: this creates conflicts" : r.error, {
        description: detail ? `${detail}. Open the shift to review or override.` : undefined,
      });
    } else {
      toast.success("Shift moved");
    }
  };

  if (!mounted) return <div className="h-[600px] animate-pulse rounded-xl bg-muted" aria-busy="true" />;

  return (
    <div className="grid gap-4">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4" role="group" aria-label="Filter shifts">
        <NativeSelect aria-label="Filter by worker" value={filters.employee} onChange={(e) => setFilters((f) => ({ ...f, employee: e.target.value }))}>
          <option value="">All workers</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect aria-label="Filter by participant" value={filters.participant} onChange={(e) => setFilters((f) => ({ ...f, participant: e.target.value }))}>
          <option value="">All participants</option>
          {participants.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </NativeSelect>
        <NativeSelect aria-label="Filter by status" value={filters.status} onChange={(e) => setFilters((f) => ({ ...f, status: e.target.value }))}>
          <option value="">All except cancelled</option>
          <option value="unfilled">Needs workers</option>
          {SHIFT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {label(s)}
            </option>
          ))}
        </NativeSelect>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setFilters((f) => ({ ...f, location: String(new FormData(e.currentTarget).get("location") ?? "") }));
          }}
        >
          <Input name="location" placeholder="Location or suburb, then Enter" aria-label="Filter by location" defaultValue={filters.location} />
        </form>
      </div>

      <Legend />

      <div className="roster-calendar rounded-xl border bg-card p-2 sm:p-4">
        <FullCalendar
          ref={calendar}
          key={isMobile ? "m" : "d"}
          plugins={[dayGridPlugin, timeGridPlugin, listPlugin, interactionPlugin]}
          timeZone="UTC"
          initialView={isMobile ? "listWeek" : "timeGridWeek"}
          initialDate={initialDate}
          headerToolbar={
            isMobile
              ? { left: "title", right: "prev,next" }
              : { left: "prev,next today", center: "title", right: "dayGridMonth,timeGridWeek,timeGridDay,listMonth" }
          }
          footerToolbar={isMobile ? { center: "today listWeek,timeGridDay" } : undefined}
          titleFormat={isMobile ? { day: "numeric", month: "short" } : undefined}
          // Text arrows instead of icon fonts: the icons have no text alternative (axe role-img-alt).
          buttonIcons={false}
          buttonText={{ prev: "‹", next: "›", today: "Today", month: "Month", week: "Week", day: "Day", list: "List" }}
          buttonHints={{ prev: "Previous $0", next: "Next $0", today: "Go to today" }}
          views={{ listWeek: { buttonText: "List" }, listMonth: { buttonText: "List" } }}
          firstDay={1}
          locale="en-AU"
          height="auto"
          nowIndicator
          slotMinTime="00:00:00"
          scrollTime="07:00:00"
          allDaySlot={false}
          eventSources={eventSources}
          editable={canEdit}
          eventDurationEditable={canEdit}
          selectable={canEdit}
          selectMirror
          eventDrop={move}
          eventResize={move}
          select={(info) => {
            const s = wall(info.start);
            const e = wall(info.end);
            const allDay = info.allDay;
            router.push(
              `/roster/shifts/new?date=${s.slice(0, 10)}` + (allDay ? "" : `&start=${s.slice(11, 16)}&end=${e.slice(11, 16)}`),
            );
          }}
          eventClick={(info) => {
            info.jsEvent.preventDefault();
            router.push(`/roster/shifts/${info.event.id}`);
          }}
          eventContent={renderEvent}
          eventDidMount={(info) => {
            const status = info.event.extendedProps.status as ShiftStatus;
            info.el.style.setProperty("--fc-event-bg-color", SHIFT_STATUS_COLOR[status]);
            info.el.style.setProperty("--fc-event-border-color", SHIFT_STATUS_COLOR[status]);
            const p = info.event.extendedProps;
            info.el.setAttribute(
              "aria-label",
              `${info.event.title}, ${label(status)}. ${(p.participants as string[]).join(", ")}. ${(p.workers as string[]).join(", ") || "No workers"}`,
            );
          }}
          noEventsContent="No shifts in this period"
        />
      </div>
    </div>
  );
}

function renderEvent(arg: EventContentArg) {
  const p = arg.event.extendedProps as { participants: string[]; workers: string[]; unfilled: boolean; status: ShiftStatus };
  const list = arg.view.type.startsWith("list");
  return (
    <div className={`overflow-hidden text-xs leading-tight ${list ? "text-foreground" : ""}`}>
      <div className="flex items-center gap-1 font-medium">
        {p.unfilled && <TriangleAlert className="size-3 shrink-0" aria-label="Needs workers" />}
        {!list && <span>{arg.timeText}</span>}
        <span className="truncate">{arg.event.title}</span>
        {list && <span className="ml-1 text-muted-foreground">· {label(p.status)}</span>}
      </div>
      {p.participants.length > 0 && <div className="truncate">{p.participants.join(", ")}</div>}
      <div className="truncate">{p.workers.length ? p.workers.join(", ") : "Unallocated"}</div>
    </div>
  );
}

function Legend() {
  const shown: ShiftStatus[] = ["draft", "open", "offered", "assigned", "accepted", "declined", "completed", "cancelled"];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground" aria-label="Status colours">
      {shown.map((s) => (
        <li key={s} className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: SHIFT_STATUS_COLOR[s] }} aria-hidden />
          {label(s)}
        </li>
      ))}
    </ul>
  );
}
