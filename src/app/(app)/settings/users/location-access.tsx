"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { setMemberScope } from "../actions";

import { scopeLabel, type LocationOption } from "@/lib/auth/scope";

export { scopeLabel, type LocationOption };

/**
 * Checkbox list for choosing locations. `allowAll` is false for
 * location-limited managers, who can only give access to their own locations.
 */
export function LocationPicker({
  locations,
  all,
  selected,
  onChange,
  allowAll,
  name,
}: {
  locations: LocationOption[];
  all: boolean;
  selected: string[];
  onChange: (all: boolean, selected: string[]) => void;
  allowAll: boolean;
  name: string;
}) {
  return (
    <fieldset className="grid gap-2 text-sm">
      <legend className="sr-only">Location access</legend>
      {allowAll && (
        <label className="flex items-center gap-2">
          <input type="radio" name={`${name}-mode`} className="accent-primary" checked={all} onChange={() => onChange(true, selected)} />
          All locations
        </label>
      )}
      <label className="flex items-center gap-2">
        <input
          type="radio"
          name={`${name}-mode`}
          className="accent-primary"
          checked={!all}
          onChange={() => onChange(false, selected)}
          disabled={!allowAll}
        />
        Only these locations
      </label>
      {!all && (
        <ul className="grid gap-1.5 pl-6">
          {locations.length === 0 && <li className="text-muted-foreground">No locations set up yet (Settings → Locations).</li>}
          {locations.map((l) => (
            <li key={l.id}>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  checked={selected.includes(l.id)}
                  onChange={(e) => onChange(false, e.target.checked ? [...selected, l.id] : selected.filter((x) => x !== l.id))}
                />
                {l.name}
              </label>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}

export function LocationAccessButton({
  membershipId,
  name,
  current,
  locations,
  allowAll,
}: {
  membershipId: string;
  name: string;
  current: string[] | null;
  locations: LocationOption[];
  allowAll: boolean;
}) {
  const [all, setAll] = useState(current === null);
  const [selected, setSelected] = useState<string[]>(current ?? []);
  return (
    <ConfirmDialog
      trigger={
        <Button variant="ghost" size="sm" className="h-auto px-1 py-0 text-left font-normal whitespace-normal">
          {scopeLabel(current, locations)}
          <span className="sr-only">, change location access for {name}</span>
        </Button>
      }
      title={`Location access for ${name}`}
      description="Limits which houses' shifts, participants and staff they can see and manage. Organisation settings, users and roles are not affected."
      confirmLabel="Save"
      onConfirm={async () => {
        const r = await setMemberScope(membershipId, all, all ? [] : selected);
        if (r.error) toast.error(r.error);
        else toast.success("Location access saved");
      }}
    >
      <LocationPicker
        name={`scope-${membershipId}`}
        locations={locations}
        all={all}
        selected={selected}
        allowAll={allowAll}
        onChange={(a, s) => {
          setAll(a);
          setSelected(s);
        }}
      />
    </ConfirmDialog>
  );
}
