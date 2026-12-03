import Link from "next/link";
import { ChevronRight, Clock, MapPin, UserRound } from "lucide-react";
import { StatusBadge } from "@/components/status-badge";
import { label } from "@/lib/domain";
import { formatShiftTime } from "@/lib/tz";

/** Compact, touch-friendly shift summary used in worker views and dashboards. */
export function ShiftCard({
  href,
  title,
  category,
  startsAt,
  endsAt,
  timezone,
  status,
  participants,
  location,
  workers,
  children,
}: {
  href: string;
  title: string;
  category?: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  status: string;
  participants?: string[];
  location?: string | null;
  workers?: string[];
  children?: React.ReactNode;
}) {
  const t = formatShiftTime(startsAt, endsAt, timezone);
  return (
    <div className="rounded-xl border bg-card">
      <Link href={href} className="flex items-start gap-3 p-4 hover:bg-muted/40">
        <div className="grid flex-1 gap-1.5 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold">{title}</span>
            <StatusBadge value={status} />
          </div>
          <div className="flex items-center gap-1.5 text-muted-foreground">
            <Clock className="size-3.5 shrink-0" aria-hidden />
            <span>
              {t.day} · {t.range}
            </span>
          </div>
          {participants && participants.length > 0 && (
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <UserRound className="size-3.5 shrink-0" aria-hidden /> {participants.join(", ")}
            </div>
          )}
          {location && (
            <div className="flex items-center gap-1.5 text-muted-foreground">
              <MapPin className="size-3.5 shrink-0" aria-hidden /> {location}
            </div>
          )}
          {workers && <div className="text-muted-foreground">{workers.length ? workers.join(", ") : "No workers allocated"}</div>}
          {category && <div className="text-xs text-muted-foreground">{label(category)}</div>}
        </div>
        <ChevronRight className="mt-1 size-4 shrink-0 text-muted-foreground" aria-hidden />
      </Link>
      {children && <div className="border-t px-4 py-3">{children}</div>}
    </div>
  );
}
