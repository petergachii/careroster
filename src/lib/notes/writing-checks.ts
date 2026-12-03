/**
 * Rule-based writing checks for progress notes. These are simple word lists,
 * NOT artificial intelligence: they run in the browser, send nothing anywhere,
 * and only suggest — the worker decides what to change.
 */

export type NoteSection = { code: string; label: string; required: boolean };
export type WritingFinding = { section: string | null; kind: "missing" | "vague" | "subjective" | "short"; message: string };

/** Words that judge or label rather than describe what was seen and heard. */
const SUBJECTIVE: [RegExp, string][] = [
  [/\b(aggressive|violent)\b/i, "Describe what the person did and said, instead of a label like “aggressive”."],
  [/\b(non[- ]?compliant|refused to comply|uncooperative|difficult)\b/i, "Describe the choice the person made and what happened, rather than “non-compliant” or “difficult”."],
  [/\b(manipulative|attention[- ]seeking|naughty|lazy|rude)\b/i, "This word judges the person. Record the behaviour and the circumstances instead."],
  [/\b(bad mood|in a mood|grumpy)\b/i, "Describe the signs you noticed (e.g. “spoke little, frowned, said they were tired”)."],
];

/** Phrases that say little on their own. */
const VAGUE: [RegExp, string][] = [
  [/^\s*(fine|good|ok|okay|all good|no issues|nothing to report|n\/?a)\s*\.?\s*$/i, "Add what you actually observed, even briefly."],
  [/\b(as usual|same as always|normal day)\b/i, "Say what “usual” looked like today."],
  [/\b(seemed|appeared)\s+(happy|sad|fine|ok|okay|upset)\b/i, "Note what made it seem that way (words, expression, actions)."],
];

export function checkNote(content: Record<string, string>, sections: NoteSection[]): WritingFinding[] {
  const out: WritingFinding[] = [];
  for (const s of sections) {
    const text = (content[s.code] ?? "").trim();
    if (!text) {
      if (s.required) out.push({ section: s.code, kind: "missing", message: `${s.label} is required.` });
      continue;
    }
    if (s.required && text.split(/\s+/).length < 4) out.push({ section: s.code, kind: "short", message: `${s.label}: add a little more detail.` });
    for (const [re, msg] of VAGUE) if (re.test(text)) out.push({ section: s.code, kind: "vague", message: `${s.label}: ${msg}` });
    for (const [re, msg] of SUBJECTIVE) if (re.test(text)) out.push({ section: s.code, kind: "subjective", message: `${s.label}: ${msg}` });
  }
  return out;
}
