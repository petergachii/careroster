/**
 * Loading a document for in-app preview (1.2.4).
 *
 * Every module that stores files exposes a preview endpoint (for employee
 * documents, /documents/<id>/preview). The endpoint checks access on the
 * server as the signed-in user, records the view, and answers with a
 * short-lived signed link plus the file's name, type and size (PreviewInfo).
 * The browser then downloads the file itself with that link, from private
 * storage, and renders it. Nothing is ever made public.
 *
 * A signed link can expire while a document is open (or if the device
 * slept). The file is read in one go, so an expiry can only happen before
 * reading starts; when storage refuses the link, a new one is requested once
 * (marked as a renewal so it isn't recorded as another view).
 */

export type PreviewInfo = {
  url: string;
  expiresAt: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number | null;
};

export type PreviewKind = "pdf" | "image" | "unsupported";

export type PreviewErrorKind = "not_found" | "signed_out" | "expired" | "network" | "too_large" | "empty" | "server";

export class PreviewError extends Error {
  constructor(
    public kind: PreviewErrorKind,
    message: string,
  ) {
    super(message);
  }
}

/** Largest file the viewer reads into memory (storage allows 10 MB). */
export const MAX_PREVIEW_BYTES = 25 * 1024 * 1024;

const IMAGE_TYPES = new Set(["image/png", "image/jpeg"]);

export function previewKind(mimeType: string, fileName: string): PreviewKind {
  const ext = fileName.toLowerCase().split(".").pop() ?? "";
  if (mimeType === "application/pdf" || (!mimeType && ext === "pdf")) return "pdf";
  if (IMAGE_TYPES.has(mimeType) || (!mimeType && ["png", "jpg", "jpeg"].includes(ext))) return "image";
  return "unsupported";
}

export const ERROR_MESSAGES: Record<PreviewErrorKind, string> = {
  not_found: "This document doesn't exist or you don't have access to it.",
  signed_out: "Your session has ended. Sign in again to view this document.",
  expired: "The secure link for this document expired before it could be opened.",
  network: "The document couldn't be loaded. Check your connection and try again.",
  too_large: "This file is too large to preview. Download it instead.",
  empty: "This document has no file content.",
  server: "Something went wrong loading this document. Try again.",
};

type Fetch = typeof fetch;

export async function fetchPreviewInfo(endpoint: string, opts: { refresh?: boolean; signal?: AbortSignal; fetchImpl?: Fetch } = {}): Promise<PreviewInfo> {
  const f = opts.fetchImpl ?? fetch;
  const url = opts.refresh ? `${endpoint}${endpoint.includes("?") ? "&" : "?"}refresh=1` : endpoint;
  let res: Response;
  try {
    res = await f(url, { cache: "no-store", credentials: "same-origin", signal: opts.signal, headers: { Accept: "application/json" } });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new PreviewError("network", ERROR_MESSAGES.network);
  }
  if (res.status === 401 || (res.redirected && new URL(res.url).pathname === "/login")) throw new PreviewError("signed_out", ERROR_MESSAGES.signed_out);
  if (res.status === 404 || res.status === 403) throw new PreviewError("not_found", ERROR_MESSAGES.not_found);
  if (!res.ok) throw new PreviewError("server", ERROR_MESSAGES.server);
  const info = (await res.json().catch(() => null)) as PreviewInfo | null;
  if (!info || typeof info.url !== "string" || typeof info.fileName !== "string") throw new PreviewError("server", ERROR_MESSAGES.server);
  return info;
}

/** Read the file with progress. Storage answers 400/401/403 to an expired or invalid signed link. */
export async function fetchFileBytes(
  url: string,
  opts: { signal?: AbortSignal; onProgress?: (loaded: number, total: number | null) => void; expectedSize?: number | null; fetchImpl?: Fetch } = {},
): Promise<Uint8Array> {
  const f = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await f(url, { cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer", signal: opts.signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new PreviewError("network", ERROR_MESSAGES.network);
  }
  if (res.status === 400 || res.status === 401 || res.status === 403) throw new PreviewError("expired", ERROR_MESSAGES.expired);
  if (res.status === 404) throw new PreviewError("not_found", ERROR_MESSAGES.not_found);
  if (!res.ok) throw new PreviewError("server", ERROR_MESSAGES.server);
  const header = Number(res.headers.get("content-length"));
  const total = Number.isFinite(header) && header > 0 ? header : (opts.expectedSize ?? null);
  if (total !== null && total > MAX_PREVIEW_BYTES) throw new PreviewError("too_large", ERROR_MESSAGES.too_large);

  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    opts.onProgress?.(buf.length, total);
    if (!buf.length) throw new PreviewError("empty", ERROR_MESSAGES.empty);
    return buf;
  }
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      loaded += value.length;
      if (loaded > MAX_PREVIEW_BYTES) {
        await reader.cancel();
        throw new PreviewError("too_large", ERROR_MESSAGES.too_large);
      }
      chunks.push(value);
      opts.onProgress?.(loaded, total);
    }
  } catch (e) {
    if (e instanceof PreviewError || (e as Error).name === "AbortError") throw e;
    throw new PreviewError("network", ERROR_MESSAGES.network);
  }
  if (!loaded) throw new PreviewError("empty", ERROR_MESSAGES.empty);
  const out = new Uint8Array(loaded);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** Ask for a link, read the file, and renew the link once if storage says it has expired. */
export async function loadPreview(
  endpoint: string,
  opts: { signal?: AbortSignal; onProgress?: (loaded: number, total: number | null) => void; onInfo?: (info: PreviewInfo) => void; fetchImpl?: Fetch } = {},
): Promise<{ info: PreviewInfo; bytes: Uint8Array }> {
  let info = await fetchPreviewInfo(endpoint, opts);
  opts.onInfo?.(info);
  if (info.sizeBytes === 0) throw new PreviewError("empty", ERROR_MESSAGES.empty);
  try {
    return { info, bytes: await fetchFileBytes(info.url, { ...opts, expectedSize: info.sizeBytes }) };
  } catch (e) {
    if (!(e instanceof PreviewError) || e.kind !== "expired") throw e;
  }
  info = await fetchPreviewInfo(endpoint, { ...opts, refresh: true });
  opts.onInfo?.(info);
  return { info, bytes: await fetchFileBytes(info.url, { ...opts, expectedSize: info.sizeBytes }) };
}

/** The first bytes really are the type the file claims (a renamed file shows an error, not garbage). */
export function contentMatches(kind: PreviewKind, bytes: Uint8Array): boolean {
  const b = bytes;
  if (kind === "pdf") {
    // "%PDF-" may follow a little leading junk; PDF readers accept up to 1 KB of it.
    const head = new TextDecoder("latin1").decode(b.subarray(0, 1024));
    return head.includes("%PDF-");
  }
  if (kind === "image") {
    const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
    const jpg = b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
    return png || jpg;
  }
  return false;
}

export function formatSize(bytes: number | null | undefined): string {
  if (!bytes) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
