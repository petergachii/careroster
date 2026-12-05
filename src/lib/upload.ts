/**
 * Browser-side file upload to private Supabase Storage, with real progress.
 *
 * supabase-js `upload()` uses fetch, which reports no upload progress, so
 * large files on phones looked frozen. XMLHttpRequest gives byte counts. The
 * request carries the signed-in user's own access token, so the storage
 * policies (who may write to which employee's folder) apply exactly as before.
 */

export type UploadStage = "ready" | "validating" | "uploading" | "saving" | "done" | "failed";

export type UploadState = {
  stage: UploadStage;
  /** Bytes sent so far and the total, while uploading. */
  sent?: number;
  total?: number;
  /** Set once the file is safely in storage, so a retry doesn't send it again. */
  uploadedPath?: string;
  error?: string;
  /** The step that failed, so the progress list can point at it. */
  failedAt?: "validating" | "uploading" | "saving";
  /** Final status from the server (what the person should read). */
  message?: string;
  /** Measured durations, reported with the save for monitoring. */
  transferMs?: number;
};

export const STAGE_LABELS: Record<UploadStage, string> = {
  ready: "Ready",
  validating: "Checking the file",
  uploading: "Uploading",
  saving: "Checking and saving details",
  done: "Done",
  failed: "Didn't finish",
};

/** Whole-number percentage, only when it's genuinely measurable. */
export function uploadPercent(state: Pick<UploadState, "sent" | "total">): number | null {
  if (!state.total || state.sent === undefined) return null;
  return Math.max(0, Math.min(100, Math.floor((state.sent / state.total) * 100)));
}

export class UploadError extends Error {
  constructor(
    message: string,
    readonly kind: "network" | "timeout" | "aborted" | "rejected" | "auth",
  ) {
    super(message);
  }
}

/** Turn a storage error response into a message a person can act on. */
export function storageErrorMessage(status: number, body: string): UploadError {
  // Storage reports an expired session as 400 as well as 401/403.
  if (/jwt expired|exp claim|invalid jwt|token.*expired/i.test(body) || status === 401) {
    return new UploadError("Your session has expired. Sign in again, then retry.", "auth");
  }
  if (status === 403 || /row-level security|unauthori[sz]ed/i.test(body)) {
    return new UploadError("You don't have permission to upload this document.", "rejected");
  }
  if (status === 409 || /already exists|duplicate/i.test(body)) return new UploadError("This file was already uploaded. Retry to finish saving it.", "rejected");
  if (status === 413 || /too large|size/i.test(body)) return new UploadError("The file must be 10 MB or smaller.", "rejected");
  if (status === 415 || /mime|type/i.test(body)) return new UploadError("Choose a PDF, PNG or JPG file.", "rejected");
  return new UploadError("The upload didn't finish. Check your connection and try again.", "network");
}

export function uploadToStorage(opts: {
  supabaseUrl: string;
  apiKey: string;
  accessToken: string;
  bucket: string;
  path: string;
  file: Blob;
  contentType: string;
  onProgress?: (sent: number, total: number) => void;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const encoded = opts.path.split("/").map(encodeURIComponent).join("/");
    xhr.open("POST", `${opts.supabaseUrl}/storage/v1/object/${opts.bucket}/${encoded}`);
    xhr.setRequestHeader("Authorization", `Bearer ${opts.accessToken}`);
    xhr.setRequestHeader("apikey", opts.apiKey);
    xhr.setRequestHeader("Content-Type", opts.contentType);
    xhr.setRequestHeader("x-upsert", "false"); // never overwrite an existing file
    xhr.setRequestHeader("Cache-Control", "max-age=0");
    // Generous: a 10 MB file on a slow mobile link can take a couple of minutes.
    xhr.timeout = opts.timeoutMs ?? 180_000;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) opts.onProgress?.(e.loaded, e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        opts.onProgress?.(opts.file.size, opts.file.size);
        resolve();
      } else reject(storageErrorMessage(xhr.status, xhr.responseText || ""));
    };
    xhr.onerror = () => reject(new UploadError("The upload didn't finish. Check your connection and try again.", "network"));
    xhr.ontimeout = () => reject(new UploadError("The upload took too long. Check your connection and try again.", "timeout"));
    xhr.onabort = () => reject(new UploadError("Upload cancelled.", "aborted"));
    if (opts.signal) {
      if (opts.signal.aborted) return xhr.abort();
      opts.signal.addEventListener("abort", () => xhr.abort(), { once: true });
    }
    xhr.send(opts.file);
  });
}

/** First bytes of a local file, to catch a renamed file before uploading it. */
export async function readFileHead(file: Blob, n = 16): Promise<Uint8Array> {
  return new Uint8Array(await file.slice(0, n).arrayBuffer());
}
