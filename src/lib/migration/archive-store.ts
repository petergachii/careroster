/**
 * Keeps the chosen ZIP in memory for this browser tab, so moving from
 * "choose file" to "review" to "upload" doesn't ask for it again. Nothing is
 * stored on disk; reloading the page forgets it (the page then asks for the
 * same archive and checks it by its fingerprint).
 */
const files = new Map<string, File>();

export const archiveStore = {
  get: (batchId: string) => files.get(batchId) ?? null,
  set: (batchId: string, file: File) => void files.set(batchId, file),
  delete: (batchId: string) => void files.delete(batchId),
};
