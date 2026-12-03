# CareRoster — Changelog

## Version numbering

Every completed stage (and every later update) is released as the next version:
`1.0.1, 1.0.2 … 1.0.9`, then `1.1.0, 1.1.1 … 1.1.9`, then `1.2.0`, and so on.
The last number counts 1–9; after 9 the middle number goes up and the last returns to 0.

- `npm run version:next` prints the next number; `npm run version:next -- --write` sets it in `package.json`.
- Each release is a git tag (`v1.0.7`) on the commit that went to production.
- The running version is shown at the bottom of the sidebar.

## 1.0.9 — Phase 2 Stage 4: structured progress notes (3 Dec 2026)
- One note per worker, participant and shift, written from the shift page; 14 standard sections (presentation, activities, personal care, meals, community, choices, goals, behaviours, antecedents, strategies, medication observations, staff communication, incidents, follow-up)
- Administrators choose which sections are shown and which are required — for every note or only for particular support types (Settings → Progress notes)
- Draft → submit → (return for clarification → resubmit) → approve; approval can be required or optional per organisation
- Submitted notes are never overwritten: changes are amendments with a reason, the previous text is kept and shown, and the other side is notified
- Only the author and administrators/coordinators can read a note; note text is not copied into the audit log
- Writing checks (rule-based, in the browser, not AI) flag missing required sections, vague phrases and judgemental words
- AI writing assistant: interface and safeguards only. No AI provider is connected, so it shows as unavailable; nothing is sent anywhere. Redaction of names, NDIS numbers, phone numbers, emails and addresses is built and tested for when one is approved
- Progress notes page (workers: notes to write, drafts, returned; coordinators: review queue); dashboards show notes to write / awaiting review; shift page lists its notes
- Migrations 0017–0018; 9 new database tests and 7 new unit tests (126 total)

## 1.0.8 — Phase 2 Stage 3: shift checklists (3 Dec 2026)
- Administrators create checklists for a support type, a participant, or both (Settings → Checklists)
- Tasks can require an explanation when not completed, and can be limited to workers holding a credential (e.g. medication)
- The checklist is copied onto the shift when work starts (a snapshot), so later template edits never change past shifts
- Workers answer each task: completed, not completed, not applicable, participant declined or unable to complete, with optional observations; open from clock-in until 12 hours after clock-out
- Only workers confirmed on the shift see its checklist; coordinators see the answers, who gave them and when
- Shift page warns when a support type requires a checklist and none was started
- Migration 0016; 8 new database tests

## 1.0.7 — Phase 2 Stage 2: shift attendance (3 Dec 2026)
- Clock in / clock out on the worker's phone, with server time, from 60 minutes before the start until the scheduled finish
- A reason is required when more than 10 minutes late or leaving more than 10 minutes early; both are recorded as exceptions
- Clock-out asks whether the shift was completed and what wasn't; coordinators are notified
- Duplicate clock-ins are impossible (one attendance per allocation) and a repeated request after a dropped connection returns the original record
- Worked time is calculated in the database
- Exceptions: late arrival, early departure, missed clock-in/out (detected automatically), no-show, participant or worker cancellation, interrupted shift, emergency termination; workers can report the ones they'd know about; coordinators record and resolve
- Coordinator corrections keep every original and new value, who changed it, when and why; the worker is notified and can see the history
- Shifts move to "In progress" at the first clock-in and "Completed" when every worker has clocked out or is recorded as a no-show/cancellation
- Optional location evidence (off by default; per-clock consent; one point, never tracked)
- Dashboards: who is on shift now and open attendance exceptions (managers); "you're clocked in" banner (workers)
- Migrations 0014–0015; 14 new database tests (102 total)

## 1.0.6 — Phase 2 Stage 1: foundations and mobile worker app (3 Dec 2026)
- Configurable support types (staffing, worker instructions, required credentials); missing or expired credentials flagged on allocation
- Service locations (branches, SIL homes, programs); shifts can be linked to one
- Shift contact person and an append-only shift history
- Participant alerts, goals, worker instructions, communication and support preferences (shown to confirmed workers only)
- Worker bottom tab bar on phones, profile page, richer dashboard and shift page
- Migration 0013

## 1.0.5 — Phase 1 Stage 5: testing and hardening (3 Dec 2026)
- CI on every push; public end-to-end tests on desktop and mobile with accessibility scans
- RLS performance fix (worker unfiltered read 1,775 ms → 12 ms on 50,000 shifts); migrations 0011–0012

## 1.0.4 — Phase 1 Stage 4: dashboards and notifications (3 Dec 2026)
- Administrator, coordinator and worker dashboards; notification centre with live badge; My shifts with accept/decline

## 1.0.3 — Phase 1 Stage 3: rostering (3 Dec 2026)
- Shifts, recurring series, conflict checks with administrator override, calendar with drag-and-drop, availability and leave

## 1.0.2 — Phase 1 Stage 2: people (3 Dec 2026)
- Organisation settings and logo, invitations, user management, participants, employees

## 1.0.1 — Phase 1 Stage 1: foundation (3 Dec 2026)
- Architecture, multi-tenant schema with RLS, authentication, onboarding, app shell, database security tests
