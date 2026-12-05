/**
 * Reads a ZIP of employee documents in the browser (1.2.3). Only the
 * archive's directory is read at first; files are read one at a time when
 * they are uploaded. Paths are labels: nothing is ever written using them.
 *
 * An optional manifest (manifest.csv or index.csv at the top level) can say
 * which employee and category each file is for, with dates and a reference.
 */
import { decodeText, parseCsv } from "./csv";
import { fold } from "./mapping";
import { crc32, readZipDirectory, readZipEntry, type ZipEntry, type ZipLimits } from "./zip";

export const DOCUMENT_ZIP_LIMITS: ZipLimits = {
  maxEntries: 2_000,
  // Larger than the 10 MB document limit so oversized files are listed (and skipped) rather than refusing the archive.
  maxEntryBytes: 200 * 1024 * 1024,
  maxTotalBytes: 2 * 1024 * 1024 * 1024,
  maxRatio: 100,
  maxDepth: 6,
  maxPathLength: 400,
};
export const MAX_ARCHIVE_BYTES = 2 * 1024 * 1024 * 1024;

export type ManifestEntry = { employee?: string; category?: string; issued_on?: string; expires_on?: string; reference_number?: string };
export type ArchiveEntry = { path: string; size: number; crc32: number; problem: string | null; manifest?: ManifestEntry };
export type Archive = { entries: ArchiveEntry[]; zip: ZipEntry[]; manifestName: string | null; manifestProblem: string | null; fingerprint: string };

const MANIFEST_NAMES = ["manifest.csv", "index.csv", "documents.csv"];
const COLUMNS: Record<keyof ManifestEntry | "file", string[]> = {
  file: ["file", "filename", "file name", "path", "file path", "document"],
  employee: ["employee", "employee id", "staff id", "email", "employee email", "name", "employee name", "worker"],
  category: ["category", "document type", "type", "document category"],
  issued_on: ["issued", "issued on", "issue date", "date issued", "start date"],
  expires_on: ["expires", "expires on", "expiry", "expiry date", "expiration date", "valid until"],
  reference_number: ["reference", "reference number", "ref", "number", "card number", "certificate number"],
};

/** Map a manifest's headings; null when the file or employee column can't be found. */
export function manifestColumns(header: string[]): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const [key, names] of Object.entries(COLUMNS)) {
    const i = header.findIndex((h) => names.some((n) => fold(n) === fold(h)));
    if (i >= 0) out[key] = i;
  }
  return out.file !== undefined && out.employee !== undefined ? out : null;
}

export function parseManifest(text: string): { byPath: Map<string, ManifestEntry>; problem: string | null } {
  const [header = [], ...rows] = parseCsv(text);
  const cols = manifestColumns(header);
  if (!cols) {
    return { byPath: new Map(), problem: "The manifest needs a file column and an employee column (for example \"File\" and \"Employee ID\")." };
  }
  const byPath = new Map<string, ManifestEntry>();
  for (const r of rows) {
    const get = (k: string) => (cols[k] !== undefined ? (r[cols[k]] ?? "").trim() || undefined : undefined);
    const file = get("file");
    if (!file) continue;
    byPath.set(file.replace(/\\/g, "/").replace(/^\.?\//, "").toLowerCase(), {
      employee: get("employee"),
      category: get("category"),
      issued_on: get("issued_on"),
      expires_on: get("expires_on"),
      reference_number: get("reference_number"),
    });
  }
  return { byPath, problem: null };
}

/** Read the directory (and manifest, if any) of a document archive. */
export async function readArchive(file: Blob): Promise<Archive> {
  const zip = await readZipDirectory(file, DOCUMENT_ZIP_LIMITS);
  const files = zip.filter((e) => !e.directory);
  const manifestEntry = files.find((e) => e.folders.length === 0 && MANIFEST_NAMES.includes(e.name.toLowerCase()) && !e.problem);
  let manifest = new Map<string, ManifestEntry>();
  let manifestProblem: string | null = null;
  if (manifestEntry) {
    const parsed = parseManifest(decodeText(await readZipEntry(file, manifestEntry)));
    manifest = parsed.byPath;
    manifestProblem = parsed.problem;
  }
  const entries: ArchiveEntry[] = files
    .filter((e) => e !== manifestEntry)
    .map((e) => {
      const m = manifest.get(e.path.toLowerCase()) ?? manifest.get(e.name.toLowerCase());
      return { path: e.path, size: e.size, crc32: e.crc32, problem: e.problem, ...(m ? { manifest: m } : {}) };
    });
  // Identifies this archive if the page is reopened: size plus a checksum of the listing.
  const listing = new TextEncoder().encode(zip.map((e) => `${e.path}:${e.size}:${e.crc32}`).join("\n"));
  const fingerprint = `${file.size}:${zip.length}:${crc32(listing).toString(16)}`;
  return { entries, zip, manifestName: manifestEntry?.name ?? null, manifestProblem, fingerprint };
}
