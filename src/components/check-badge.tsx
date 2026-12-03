import { StatusBadge } from "@/components/status-badge";
import { label } from "@/lib/domain";
import { expiryState, formatDate } from "@/lib/format";

/** Worker check status that also flags an expiry that has passed or is within 30 days. */
export function CheckBadge({ status, expiry }: { status: string; expiry?: string | null }) {
  const state = expiryState(expiry);
  if (status === "cleared" && state === "expired") return <StatusBadge tone="danger">Expired {formatDate(expiry)}</StatusBadge>;
  if (status === "cleared" && state === "soon") return <StatusBadge tone="warning">Expires {formatDate(expiry)}</StatusBadge>;
  return <StatusBadge value={status}>{label(status)}</StatusBadge>;
}

export function ExpiryBadge({ expiry }: { expiry: string | null }) {
  const state = expiryState(expiry);
  if (state === "none") return <span className="text-muted-foreground">No expiry</span>;
  if (state === "expired") return <StatusBadge tone="danger">Expired {formatDate(expiry)}</StatusBadge>;
  if (state === "soon") return <StatusBadge tone="warning">Expires {formatDate(expiry)}</StatusBadge>;
  return <span>Expires {formatDate(expiry)}</span>;
}
