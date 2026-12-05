/**
 * Suggests which column holds which field. Rules, strongest first, each
 * recorded with the suggestion so a person can see why:
 *
 *   template    the column heading saved in a mapping template      1.00
 *   exact       heading is the field's name or label                1.00
 *   normalised  same after ignoring case, spaces and punctuation    0.95
 *   synonym     a name other systems commonly use for the field     0.90
 *   similar     most words in common with a known name        0.55–0.85
 *   content     the values are email addresses                      0.80
 *
 * Anything under CONFIRM_BELOW must be confirmed by a person; the database
 * refuses an unconfirmed mapping too. Values never leave the browser for
 * this: no outside AI is involved.
 */
import { FIELDS, type MigrationEntity } from "./fields";

export const CONFIRM_BELOW = 0.9;

export type MappingMethod = "template" | "exact" | "normalised" | "synonym" | "similar" | "content" | "manual";
export type MappingEntry = { column: number; method: MappingMethod; confidence: number; confirmed: boolean };
export type Mapping = Record<string, MappingEntry>;

export const METHOD_LABELS: Record<MappingMethod, string> = {
  template: "From template",
  exact: "Exact name",
  normalised: "Same name",
  synonym: "Common name",
  similar: "Similar name",
  content: "From the values",
  manual: "Chosen by you",
};

export const fold = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "");
const tokens = (s: string) =>
  s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0 && !["the", "of", "a"].includes(t))
    .map((t) => (t === "no" || t === "num" ? "number" : t));

/** Dice coefficient over words, allowing a word to match its prefix (e.g. "addr" ~ "address"). */
export function wordSimilarity(a: string, b: string): number {
  const ta = [...new Set(tokens(a))];
  const tb = [...new Set(tokens(b))];
  if (!ta.length || !tb.length) return 0;
  let common = 0;
  for (const x of ta) {
    if (tb.some((y) => x === y || (x.length >= 3 && y.startsWith(x)) || (y.length >= 3 && x.startsWith(y)))) common++;
  }
  return (2 * common) / (ta.length + tb.length);
}

type Candidate = { field: string; column: number; method: MappingMethod; confidence: number };

const EMAIL = /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/i;

function scoreColumn(entity: MigrationEntity, heading: string, column: number, samples: string[]): Candidate[] {
  const out: Candidate[] = [];
  const h = heading.trim();
  if (!h && !samples.length) return out;
  for (const f of FIELDS[entity]) {
    const names = [f.field, f.label, ...f.synonyms];
    let best: Candidate | null = null;
    const set = (method: MappingMethod, confidence: number) => {
      if (!best || confidence > best.confidence) best = { field: f.field, column, method, confidence };
    };
    if (h && (h === f.field || h === f.label)) set("exact", 1);
    else if (h && (fold(h) === fold(f.field) || fold(h) === fold(f.label))) set("normalised", 0.95);
    else if (h && f.synonyms.some((s) => fold(s) === fold(h))) set("synonym", 0.9);
    else if (h) {
      const s = Math.max(...names.map((n) => wordSimilarity(h, n)));
      if (s >= 0.5) set("similar", Math.min(0.85, Math.round((0.5 + 0.35 * s) * 100) / 100));
    }
    if (f.field === "email") {
      const filled = samples.filter((v) => v.trim());
      if (filled.length >= 3 && filled.filter((v) => EMAIL.test(v.trim())).length / filled.length >= 0.8) set("content", 0.8);
    }
    if (best) out.push(best);
  }
  return out;
}

/**
 * Suggest a mapping for these headings. `samples` are a few rows of values
 * (used only for content hints); `template` maps field -> heading.
 */
export function suggestMapping(
  entity: MigrationEntity,
  header: string[],
  samples: string[][] = [],
  template?: Record<string, string>,
): Mapping {
  const candidates: Candidate[] = [];
  if (template) {
    for (const [field, heading] of Object.entries(template)) {
      const column = header.findIndex((h) => fold(h) === fold(heading));
      if (column >= 0 && FIELDS[entity].some((f) => f.field === field)) candidates.push({ field, column, method: "template", confidence: 1 });
    }
  }
  header.forEach((h, column) => {
    candidates.push(...scoreColumn(entity, h ?? "", column, samples.map((r) => r[column] ?? "")));
  });
  // Strongest first; each field and each column used once. Ties go to the
  // earlier column, then to the field listed first.
  const order = new Map(FIELDS[entity].map((f, i) => [f.field, i]));
  candidates.sort(
    (a, b) =>
      b.confidence - a.confidence ||
      (a.method === "template" ? -1 : 0) - (b.method === "template" ? -1 : 0) ||
      a.column - b.column ||
      (order.get(a.field) ?? 0) - (order.get(b.field) ?? 0),
  );
  const mapping: Mapping = {};
  const usedColumns = new Set<number>();
  for (const c of candidates) {
    if (mapping[c.field] || usedColumns.has(c.column)) continue;
    mapping[c.field] = { column: c.column, method: c.method, confidence: c.confidence, confirmed: c.confidence >= CONFIRM_BELOW };
    usedColumns.add(c.column);
  }
  return mapping;
}

/** Headings of columns no field uses. */
export function unmappedColumns(header: string[], mapping: Mapping): number[] {
  const used = new Set(Object.values(mapping).map((m) => m.column));
  return header.map((_, i) => i).filter((i) => !used.has(i));
}

export function missingRequired(entity: MigrationEntity, mapping: Mapping): string[] {
  return FIELDS[entity].filter((f) => f.required && !mapping[f.field]).map((f) => f.label);
}

/** field -> heading, for saving as a template. */
export function toTemplate(header: string[], mapping: Mapping): Record<string, string> {
  return Object.fromEntries(
    Object.entries(mapping)
      .filter(([, m]) => (header[m.column] ?? "").trim())
      .map(([field, m]) => [field, header[m.column]]),
  );
}
