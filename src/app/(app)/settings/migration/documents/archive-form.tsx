"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { FileArchive, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { MAX_ARCHIVE_BYTES, readArchive, type Archive } from "@/lib/migration/archive";
import { archiveStore } from "@/lib/migration/archive-store";
import { ZipError } from "@/lib/migration/zip";
import { createDocumentBatch } from "../document-actions";

const PROBLEM_LABELS: Record<string, string> = {
  unsafe_path: "unsafe path",
  too_deep: "too many folder levels",
  too_large: "too large",
  suspicious_ratio: "possible zip bomb",
  encrypted: "password-protected",
  unsupported_method: "unsupported compression",
};
const DOC_EXT = /\.(pdf|png|jpe?g)$/i;

export function ArchiveForm() {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [archive, setArchive] = useState<Archive | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"reading" | "sending" | null>(null);

  async function onFile(f: File | null) {
    setError(null);
    setArchive(null);
    setFile(f);
    if (!f) return;
    if (!f.name.toLowerCase().endsWith(".zip")) return setError("Choose a ZIP file.");
    if (f.size > MAX_ARCHIVE_BYTES) return setError("The archive is larger than 2 GB. Split it into smaller ZIP files.");
    setBusy("reading");
    try {
      const a = await readArchive(f);
      if (!a.entries.length) setError("The archive has no files.");
      else setArchive(a);
    } catch (e) {
      setError(e instanceof ZipError ? e.message : "Couldn't read the archive.");
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    if (!file || !archive) return;
    setBusy("sending");
    setError(null);
    const r = await createDocumentBatch({
      fileName: file.name,
      fingerprint: archive.fingerprint,
      entries: archive.entries.map((e) => ({ path: e.path, size: e.size, crc32: e.crc32, problem: e.problem, ...(e.manifest ? { manifest: e.manifest } : {}) })),
    });
    if (!r.ok || !r.id) {
      setBusy(null);
      return setError(r.error ?? "Couldn't start the import.");
    }
    archiveStore.set(r.id, file);
    router.push(`/settings/migration/${r.id}`);
  }

  const docs = archive?.entries.filter((e) => !e.problem && DOC_EXT.test(e.path)) ?? [];
  const problems = archive?.entries.filter((e) => e.problem) ?? [];
  const other = (archive?.entries.length ?? 0) - docs.length - problems.length;
  return (
    <div className="grid gap-6">
      <FormField
        id="archive"
        label="ZIP archive"
        hint="Up to 2 GB and 2,000 files; each document a PDF, PNG or JPG of 10 MB or less. Put each employee's files in a folder named after them (name, employee ID or email), or include a manifest.csv with File and Employee columns. The archive is read in your browser; only approved files are uploaded."
      >
        <Input type="file" accept=".zip,application/zip" disabled={busy !== null} onChange={(e) => onFile(e.target.files?.[0] ?? null)} className="h-auto py-2" />
      </FormField>

      {busy === "reading" && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Reading the archive…
        </p>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {archive && (
        <div className="grid gap-3 text-sm">
          <p className="flex items-center gap-2">
            <FileArchive className="size-4" aria-hidden />
            <span>
              <strong>{archive.entries.length.toLocaleString("en-AU")}</strong> files: <strong>{docs.length.toLocaleString("en-AU")}</strong> PDF, PNG or JPG
              {other > 0 && `, ${other} of other types (listed, not imported)`}
              {problems.length > 0 && `, ${problems.length} that can't be read safely`}.
            </span>
          </p>
          {archive.manifestName && !archive.manifestProblem && <p>Using {archive.manifestName} to match files to employees and categories.</p>}
          {archive.manifestProblem && (
            <Alert>
              <AlertDescription>
                {archive.manifestName}: {archive.manifestProblem} Files will be matched from their folders and names instead.
              </AlertDescription>
            </Alert>
          )}
          {problems.length > 0 && (
            <details>
              <summary className="cursor-pointer">Files that won&apos;t be imported ({problems.length})</summary>
              <ul className="mt-2 grid gap-1">
                {problems.slice(0, 50).map((p) => (
                  <li key={p.path} className="break-all">
                    {p.path} <span className="text-muted-foreground">({PROBLEM_LABELS[p.problem ?? ""] ?? p.problem})</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          <Button className="min-h-11 justify-self-start sm:min-h-9" onClick={send} disabled={busy !== null}>
            {busy === "sending" && <Loader2 className="animate-spin" aria-hidden />}
            Match {archive.entries.length.toLocaleString("en-AU")} files to employees
          </Button>
        </div>
      )}
    </div>
  );
}
