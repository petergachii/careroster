"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Search } from "lucide-react";
import { Input, NativeSelect } from "@/components/ui/input";

/** Search box + status filter, kept in the URL so results are shareable and server-rendered. */
export function ListFilters({
  statuses,
  placeholder = "Search",
  statusLabel = "Status",
}: {
  statuses: { value: string; label: string }[];
  placeholder?: string;
  statusLabel?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();

  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    start(() => router.replace(`${pathname}?${next.toString()}`));
  };

  return (
    <div className="mb-4 flex flex-col gap-2 sm:flex-row" aria-busy={pending}>
      <form
        role="search"
        className="relative flex-1"
        onSubmit={(e) => {
          e.preventDefault();
          update("q", String(new FormData(e.currentTarget).get("q") ?? "").trim());
        }}
      >
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input name="q" defaultValue={params.get("q") ?? ""} placeholder={placeholder} className="pl-9" aria-label={placeholder} />
      </form>
      <NativeSelect
        aria-label={statusLabel}
        className="sm:w-48"
        value={params.get("status") ?? ""}
        onChange={(e) => update("status", e.target.value)}
      >
        {statuses.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}
