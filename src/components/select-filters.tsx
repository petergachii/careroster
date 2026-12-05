"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/input";

export type SelectFilter = { key: string; label: string; options: { value: string; label: string }[] };

/** Dropdown filters kept in the URL, so results are shareable and rendered on the server. */
export function SelectFilters({ filters }: { filters: SelectFilter[] }) {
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
  const active = filters.some((f) => params.get(f.key));
  return (
    <div className="mb-4 grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap" aria-busy={pending}>
      {filters.map((f) => (
        <label key={f.key} className="grid min-w-0 gap-1 text-xs text-muted-foreground">
          {f.label}
          <NativeSelect className="w-full text-sm text-foreground sm:w-44" value={params.get(f.key) ?? ""} onChange={(e) => update(f.key, e.target.value)}>
            {f.options.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </NativeSelect>
        </label>
      ))}
      {active && (
        <Button variant="ghost" size="sm" onClick={() => start(() => router.replace(pathname))}>
          Clear filters
        </Button>
      )}
    </div>
  );
}
