/** A location someone can be limited to. */
export type LocationOption = { id: string; name: string };

/** Summary of someone's location access: "All locations", "House A, House B" or "No locations". */
export function scopeLabel(ids: string[] | null, locations: LocationOption[]): string {
  if (ids === null) return "All locations";
  const names = locations.filter((l) => ids.includes(l.id)).map((l) => l.name);
  return names.length ? names.join(", ") : "No locations";
}

/**
 * Locations a manager may hand out: all of them when they have organisation-wide
 * access, otherwise only their own. The database enforces the same rule.
 */
export function grantableLocations(mine: string[] | null, all: LocationOption[]): LocationOption[] {
  return mine === null ? all : all.filter((l) => mine.includes(l.id));
}

/** True when `mine` covers everything in `theirs` (null means all locations). */
export function coversScope(mine: string[] | null, theirs: string[] | null): boolean {
  if (mine === null) return true;
  if (theirs === null) return false;
  return theirs.every((id) => mine.includes(id));
}
