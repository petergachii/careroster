/**
 * AI documentation assistant — service abstraction.
 *
 * STATUS: NOT CONNECTED. CareRoster has no approved AI provider. The assistant
 * reports itself unavailable and nothing is sent anywhere. Turning the
 * organisation setting on does not change that.
 *
 * Before a provider is connected (see docs/SECURITY.md, "AI note assistant"):
 *  - privacy impact assessment, Australian data residency and a data-processing agreement;
 *  - text must pass through redact() first; identifiers are never sent;
 *  - the provider may only suggest wording/structure and flag gaps. It must never add
 *    facts, events, medication, diagnoses or behaviours that the worker didn't write;
 *  - suggestions are shown beside the worker's own text, which is kept unchanged;
 *    nothing is applied or submitted without the worker accepting it.
 */

export type AssistantRequest = {
  /** The worker's text for one section, already redacted. */
  redactedText: string;
  sectionLabel: string;
  task: "grammar" | "structure" | "clarity" | "objectivity";
};

export type AssistantSuggestion = { suggestion: string; notes: string[] };

export type NoteAssistantStatus = { available: false; reason: string } | { available: true; provider: string };

export interface NoteAssistant {
  status(): NoteAssistantStatus;
  suggest(req: AssistantRequest): Promise<AssistantSuggestion>;
}

class UnavailableAssistant implements NoteAssistant {
  status(): NoteAssistantStatus {
    return { available: false, reason: "No approved AI provider is connected to CareRoster, so the writing assistant is not available." };
  }
  async suggest(): Promise<AssistantSuggestion> {
    throw new Error("The AI note assistant is not available.");
  }
}

/** The assistant to use. Always the unavailable one until a provider passes review. */
export function getNoteAssistant(): NoteAssistant {
  return new UnavailableAssistant();
}

/**
 * Accepting a suggestion returns NEW text; the original is never modified, so
 * callers keep both and the worker chooses. (Kept here so the rule is testable.)
 */
export function acceptSuggestion(original: string, suggestion: AssistantSuggestion | null): { original: string; proposed: string | null } {
  return { original, proposed: suggestion ? suggestion.suggestion : null };
}
