/**
 * Replace identifying details with placeholders before any text could leave
 * CareRoster. Used by the note assistant; callers pass the names they know
 * (participant, worker, contacts) so they are replaced consistently.
 */
export type RedactionResult = { text: string; replacements: { placeholder: string; original: string }[] };

const PATTERNS: [RegExp, string][] = [
  [/\b\d{9}\b/g, "[NDIS-NUMBER]"], // NDIS numbers are 9 digits
  [/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, "[EMAIL]"],
  [/(\+?61\s?|0)[2-478](\s?\d){8}\b/g, "[PHONE]"],
  [/\b\d{1,5}\s+[A-Z][a-z]+(\s[A-Z][a-z]+)*\s(Street|St|Road|Rd|Avenue|Ave|Court|Ct|Drive|Dr|Lane|Ln|Crescent|Cres|Place|Pl|Way|Parade|Pde|Boulevard|Blvd)\b/g, "[ADDRESS]"],
];

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function redact(text: string, names: string[] = []): RedactionResult {
  const replacements: RedactionResult["replacements"] = [];
  let out = text;
  // Structured identifiers first (so an email's local part isn't treated as a name).
  for (const [re, placeholder] of PATTERNS) {
    out = out.replace(re, (m) => {
      replacements.push({ placeholder, original: m });
      return placeholder;
    });
  }
  // Longest names first so "Pat Smith" is replaced before "Pat".
  const unique = [...new Set(names.map((n) => n.trim()).filter((n) => n.length >= 2))].sort((a, b) => b.length - a.length);
  unique.forEach((name, i) => {
    const placeholder = `[PERSON-${i + 1}]`;
    const re = new RegExp(`\\b${escape(name)}\\b`, "gi");
    if (re.test(out)) {
      out = out.replace(re, placeholder);
      replacements.push({ placeholder, original: name });
    }
  });
  return { text: out, replacements };
}
