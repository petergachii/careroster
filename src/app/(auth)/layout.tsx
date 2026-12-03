import { CalendarHeart } from "lucide-react";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-svh lg:grid-cols-[1fr_minmax(0,560px)]">
      <aside className="relative hidden flex-col justify-between overflow-hidden bg-sidebar p-10 text-sidebar-foreground lg:flex">
        <div className="flex items-center gap-2 text-lg font-semibold">
          <CalendarHeart className="size-6" aria-hidden /> CareRoster
        </div>
        <div className="max-w-md space-y-4">
          <p className="text-3xl leading-tight font-semibold">Rostering built for NDIS support teams.</p>
          <p className="text-sidebar-muted">
            Participants, workers and shifts in one place — with conflict checks before anything is confirmed.
          </p>
        </div>
        <p className="text-xs text-sidebar-muted">Built for Australian disability support providers.</p>
      </aside>
      <main className="flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-sm">{children}</div>
      </main>
    </div>
  );
}
