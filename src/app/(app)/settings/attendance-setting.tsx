"use client";

import { useState, useTransition } from "react";
import { toast } from "sonner";
import { setAttendanceLocation, setClockOutNoteRequired } from "./actions";

export function AttendanceLocationSetting({ enabled }: { enabled: boolean }) {
  const [on, setOn] = useState(enabled);
  const [pending, start] = useTransition();
  return (
    <div className="flex items-start gap-3 text-sm">
      <input
        id="attendance-location"
        aria-describedby="attendance-location-help"
        type="checkbox"
        className="mt-0.5 size-4"
        checked={on}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.checked;
          setOn(next);
          start(async () => {
            const r = await setAttendanceLocation(next);
            if (r.error) {
              setOn(!next);
              toast.error(r.error);
            } else toast.success(r.message);
          });
        }}
      />
      <div>
        <label htmlFor="attendance-location" className="font-medium">
          Allow location evidence at clock-in and clock-out
        </label>
        <p id="attendance-location-help" className="text-muted-foreground">
          Workers are asked each time and can say no. One location point is saved with that clock action only — CareRoster never tracks workers
          continuously. Only administrators and coordinators can see that a location was recorded. Check this fits your privacy policy and
          workplace agreements before turning it on.
        </p>
      </div>
    </div>
  );
}

export function ClockOutNoteSetting({ required }: { required: boolean }) {
  const [on, setOn] = useState(required);
  const [pending, start] = useTransition();
  return (
    <div className="flex items-start gap-3 text-sm">
      <input
        id="clock-out-note"
        aria-describedby="clock-out-note-help"
        type="checkbox"
        className="mt-0.5 size-4"
        checked={on}
        disabled={pending}
        onChange={(e) => {
          const next = e.target.checked;
          setOn(next);
          start(async () => {
            const r = await setClockOutNoteRequired(next);
            if (r.error) {
              setOn(!next);
              toast.error(r.error);
            } else toast.success(r.message);
          });
        }}
      />
      <div>
        <label htmlFor="clock-out-note" className="font-medium">
          Require progress notes before clock-out
        </label>
        <p id="clock-out-note-help" className="text-muted-foreground">
          Workers can&apos;t clock out until they&apos;ve submitted a progress note for each participant on the shift. If they can&apos;t (for
          example, an emergency), they can ask a coordinator to approve clocking out without one. Applies on the web and in the mobile app.
        </p>
      </div>
    </div>
  );
}
