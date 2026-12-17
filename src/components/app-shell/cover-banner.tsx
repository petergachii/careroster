import Link from "next/link";
import { AlertTriangle } from "lucide-react";

/**
 * Shown to people who were alerted about an urgent vacancy they haven't
 * acknowledged yet. It goes away once anyone takes it on or it's filled.
 */
export function CoverBanner({ count }: { count: number }) {
  if (count < 1) return null;
  return (
    <div role="status" className="flex flex-wrap items-center gap-3 border-b border-red-300 bg-red-50 px-4 py-2 text-sm text-red-950 sm:px-6 dark:border-red-900 dark:bg-red-950 dark:text-red-50">
      <AlertTriangle className="size-4 shrink-0" aria-hidden />
      <span className="flex-1 font-medium">
        {count === 1 ? "An urgent shift needs cover." : `${count} urgent shifts need cover.`} Nobody has taken {count === 1 ? "it" : "them"} on yet.
      </span>
      <Link href="/roster/vacancies" className="font-semibold underline underline-offset-2">
        Review now
      </Link>
    </div>
  );
}
