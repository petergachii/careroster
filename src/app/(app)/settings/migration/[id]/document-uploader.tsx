"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Pause, Play } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input } from "@/components/ui/input";
import { documentFileType, formatBytes, sniffDocumentType } from "@/lib/documents";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/env";
import { readArchive } from "@/lib/migration/archive";
import { archiveStore } from "@/lib/migration/archive-store";
import { readZipEntry, ZipError, type ZipEntry } from "@/lib/migration/zip";
import { UploadError, uploadToStorage } from "@/lib/upload";
import { documentQueue, failDocument, finishDocuments, importDocument, type QueueItem } from "../document-actions";

const BUCKET = "employee-documents";
const PARALLEL = 3;

async function accessToken() {
  const { createClient } = await import("@/lib/supabase/client");
  const { data } = await createClient().auth.getSession();
  return data.session?.access_token ?? null;
}

type Totals = { files: number; done: number; failed: number; bytes: number; sentBytes: number };

/**
 * Uploads the approved files of a document import. Each file is read from
 * the archive (size and checksum enforced), checked to really be a PDF, PNG
 * or JPG, uploaded straight to the employee's private folder with progress,
 * and recorded; the server checks the stored file's type again. Failures are
 * listed and don't stop the rest. Pausing or leaving is safe: what's done is
 * recorded, and the rest continues when the page is opened again.
 */
export function DocumentUploader({ batchId, organisationId, fingerprint }: { batchId: string; organisationId: string; fingerprint: string | null }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(() => archiveStore.get(batchId));
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [totals, setTotals] = useState<Totals | null>(null);
  const [current, setCurrent] = useState<string[]>([]);
  const [failures, setFailures] = useState<{ path: string; reason: string }[]>([]);
  const stop = useRef(false);

  async function chooseAgain(f: File | null) {
    setError(null);
    if (!f) return;
    try {
      const a = await readArchive(f);
      if (fingerprint && a.fingerprint !== fingerprint) return setError("That isn't the same archive. Choose the ZIP this import was started with.");
      archiveStore.set(batchId, f);
      setFile(f);
    } catch (e) {
      setError(e instanceof ZipError ? e.message : "Couldn't read the archive.");
    }
  }

  async function run() {
    if (!file) return;
    setError(null);
    stop.current = false;
    setRunning(true);
    const q = await documentQueue(batchId);
    if (!q.ok || !q.items) {
      setRunning(false);
      return setError(q.error ?? "Couldn't load the files to upload.");
    }
    const { zip } = await readArchive(file).catch(() => ({ zip: [] as ZipEntry[] }));
    const byPath = new Map(zip.map((e) => [e.path, e]));
    const items = q.items;
    const t: Totals = { files: items.length, done: 0, failed: 0, bytes: items.reduce((n, i) => n + i.size, 0), sentBytes: 0 };
    setTotals({ ...t });
    const token = await accessToken();
    if (!token) {
      setRunning(false);
      return setError("Your session has expired. Sign in again, then continue.");
    }

    const fail = async (item: QueueItem, reason: string) => {
      await failDocument(batchId, item.row, reason);
      t.failed++;
      setFailures((f) => [...f, { path: item.path, reason }]);
    };
    const one = async (item: QueueItem) => {
      setCurrent((c) => [...c, item.path]);
      try {
        const entry = byPath.get(item.path);
        if (!entry) return await fail(item, "Not found in the archive");
        let bytes: Uint8Array;
        try {
          bytes = await readZipEntry(file, entry);
        } catch (e) {
          return await fail(item, e instanceof ZipError ? e.message : "Couldn't be read from the archive");
        }
        const type = documentFileType(`x.${item.ext}`);
        if (!type || sniffDocumentType(bytes.subarray(0, 16)) !== type.mime) {
          return await fail(item, "Not a real PDF, PNG or JPG (its content doesn't match its name)");
        }
        const path = `${organisationId}/${item.employeeId}/${crypto.randomUUID()}.${type.ext}`;
        let sentBefore = 0;
        try {
          await uploadToStorage({
            supabaseUrl: SUPABASE_URL,
            apiKey: SUPABASE_PUBLISHABLE_KEY,
            accessToken: token,
            bucket: BUCKET,
            path,
            file: new Blob([bytes as BlobPart], { type: type.mime }),
            contentType: type.mime,
            onProgress: (sent) => {
              t.sentBytes += sent - sentBefore;
              sentBefore = sent;
              setTotals({ ...t });
            },
          });
        } catch (e) {
          return await fail(item, e instanceof UploadError ? e.message : "The upload didn't finish");
        }
        const r = await importDocument(batchId, item.row, path);
        if (!r.ok) return await fail(item, r.error ?? "Couldn't be recorded");
        t.done++;
      } finally {
        setCurrent((c) => c.filter((p) => p !== item.path));
        setTotals({ ...t });
      }
    };

    let next = 0;
    await Promise.all(
      Array.from({ length: PARALLEL }, async () => {
        while (!stop.current && next < items.length) await one(items[next++]);
      }),
    );
    setRunning(false);
    if (!stop.current) {
      const f = await finishDocuments(batchId);
      if (!f.ok) return setError(f.error ?? "Couldn't finish the import.");
      archiveStore.delete(batchId);
      router.refresh();
    }
  }

  if (!file) {
    return (
      <div className="grid gap-3">
        <p className="text-sm">To upload the approved files, choose the same ZIP archive again (it stays on your computer until each file is uploaded).</p>
        <FormField id="archive-again" label="ZIP archive">
          <Input type="file" accept=".zip,application/zip" onChange={(e) => chooseAgain(e.target.files?.[0] ?? null)} className="h-auto py-2" />
        </FormField>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
    );
  }

  const handled = totals ? totals.done + totals.failed : 0;
  return (
    <div className="grid gap-3" role="status" aria-live="polite">
      {totals && (
        <>
          <progress className="upload-progress h-2 w-full" value={totals.sentBytes} max={Math.max(totals.bytes, 1)} aria-label="Upload progress" />
          <p className="text-sm text-muted-foreground">
            {handled.toLocaleString("en-AU")} of {totals.files.toLocaleString("en-AU")} files ({formatBytes(totals.sentBytes)} of {formatBytes(totals.bytes)})
            {totals.failed > 0 && ` · ${totals.failed} failed`}
            {running && " · keep this page open"}
          </p>
          {current.length > 0 && <p className="truncate text-xs text-muted-foreground">Uploading {current.join(", ")}</p>}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {running ? (
          <Button variant="outline" className="min-h-11 sm:min-h-9" onClick={() => (stop.current = true)}>
            <Pause aria-hidden /> Pause
          </Button>
        ) : (
          <Button className="min-h-11 sm:min-h-9" onClick={run}>
            <Play aria-hidden /> {totals ? "Continue" : "Upload approved files"}
          </Button>
        )}
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {failures.length > 0 && (
        <details open>
          <summary className="cursor-pointer text-sm font-medium">Files that failed ({failures.length})</summary>
          <ul className="mt-2 grid gap-1 text-sm">
            {failures.map((f) => (
              <li key={f.path} className="break-all">
                {f.path}: <span className="text-destructive">{f.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
