/**
 * When the bell animates: once per genuinely new notification delivered live
 * (never for unread ones that were already there when the page loaded), and
 * not while the person is already looking at their notifications.
 */
export type BellState = { extra: number; ring: number };

export type BellEvent =
  | { type: "live-insert"; onNotificationsPage: boolean }
  | { type: "server-count" }
  | { type: "viewed" };

export function bellReducer(state: BellState, event: BellEvent): BellState {
  switch (event.type) {
    case "live-insert":
      return { extra: state.extra + 1, ring: event.onNotificationsPage ? state.ring : state.ring + 1 };
    case "server-count":
      // The server count now includes everything delivered so far.
      return { ...state, extra: 0 };
    case "viewed":
      return { ...state, ring: 0 };
  }
}
