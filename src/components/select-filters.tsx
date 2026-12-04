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
    <div className="mb-4 flex flex-wrap items-end gap-2" aria-busy={pending}>
      {filters.map((f) => (
        <label key={f.key} className="grid gap-1 text-xs text-muted-foreground">
          {f.label}
          <NativeSelect className="w-44 text-sm text-foreground" value={params.get(f.key) ?? ""} onChange={(e) => update(f.key, e.target.value)}>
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
