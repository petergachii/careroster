/**
 * When the bell animates: once per genuinely new high or urgent notification
 * delivered live (never for unread ones that were already there when the page
 * loaded, never for routine ones), and not while the person is already looking
 * at their notifications. Every new one still counts towards the badge.
 */
export type BellState = { extra: number; ring: number };

export type BellEvent =
  | { type: "live-insert"; onNotificationsPage: boolean; priority?: string }
  | { type: "server-count" }
  | { type: "viewed" };

export function bellReducer(state: BellState, event: BellEvent): BellState {
  switch (event.type) {
    case "live-insert":
      return { extra: state.extra + 1, ring: event.onNotificationsPage || !ringsFor(event.priority) ? state.ring : state.ring + 1 };
    case "server-count":
      // The server count now includes everything delivered so far.
      return { ...state, extra: 0 };
    case "viewed":
      return { ...state, ring: 0 };
  }
}

/** Only high and urgent notifications ring the bell. Missing priority (older rows) counts as routine. */
export const ringsFor = (priority: string | undefined) => priority === "critical" || priority === "high";
