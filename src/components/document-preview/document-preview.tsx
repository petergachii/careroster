"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import dynamic from "next/dynamic";
import * as Dialog from "@radix-ui/react-dialog";
import { ChevronDown, ChevronUp, Download, Eye, FileQuestion, FileWarning, Loader2, Maximize2, RotateCw, X, ZoomIn, ZoomOut } from "lucide-react";
import { Button } from "@/components/ui/button";
import { contentMatches, formatSize, loadPreview, PreviewError, previewKind, type PreviewErrorKind, type PreviewInfo, type PreviewKind } from "@/lib/document-preview/load";

/**
 * The one document viewer in CareRoster (1.2.4). Use it anywhere a stored
 * file can be opened: give it the module's preview endpoint (which checks
 * access on the server and records the view) and, where the person may
 * download, the download URL. PDF, PNG and JPG are shown in the app; other
 * types offer Download.
 *
 *   <DocumentPreview source={{ previewUrl: `/documents/${id}/preview`, downloadUrl: `/documents/${id}/file`, title: name }} />
 */
export type PreviewSource = {
  /** Endpoint that answers with PreviewInfo (see lib/document-preview/load.ts). */
  previewUrl: string;
  /** Shown while loading; replaced by the file's name. */
  title?: string;
  /** Only where the person may download; omit to hide Download. */
  downloadUrl?: string | null;
};

const PdfView = dynamic(() => import("./pdf-view"), { ssr: false });
const ImageView = dynamic(() => import("./image-view"), { ssr: false });

const ZOOMS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3];

type State =
  | { s: "loading"; loaded: number; total: number | null }
  | { s: "opening" }
  | { s: "ready" }
  | { s: "error"; kind: PreviewErrorKind | "render" | "broken" | "mismatch"; message: string }
  | { s: "unsupported" };

export function DocumentPreview({ source, trigger, label = "Preview" }: { source: PreviewSource; trigger?: ReactNode; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Trigger asChild>
        {trigger ?? (
          <Button size="sm" variant="outline" className="min-h-11 sm:min-h-8">
            <Eye aria-hidden /> {label}
            {source.title && <span className="sr-only"> {source.title}</span>}
          </Button>
        )}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-50 bg-black/60" />
        <Dialog.Content
          className="fixed inset-0 z-50 flex flex-col bg-background outline-none sm:inset-4 sm:mx-auto sm:max-w-6xl sm:rounded-lg sm:border sm:shadow-lg"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).querySelector<HTMLElement>("[data-autofocus]")?.focus();
          }}
        >
          {open && <PreviewBody source={source} />}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function PreviewBody({ source }: { source: PreviewSource }) {
  const [state, setState] = useState<State>({ s: "loading", loaded: 0, total: null });
  const [info, setInfo] = useState<PreviewInfo | null>(null);
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [kind, setKind] = useState<PreviewKind | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [zoom, setZoom] = useState<number | "fit">("fit");
  const [scale, setScale] = useState(1);
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(1);
  const [goTo, setGoTo] = useState<{ page: number; seq: number } | undefined>();

  useEffect(() => {
    const ac = new AbortController();
    (async () => {
      try {
        const r = await loadPreview(source.previewUrl, {
          signal: ac.signal,
          onInfo: (i) => {
            setInfo(i);
            setKind(previewKind(i.mimeType, i.fileName));
          },
          onProgress: (loaded, total) => setState({ s: "loading", loaded, total }),
        });
        const k = previewKind(r.info.mimeType, r.info.fileName);
        if (k === "unsupported") return setState({ s: "unsupported" });
        if (!contentMatches(k, r.bytes)) {
          return setState({ s: "error", kind: "mismatch", message: `This file isn't really a ${k === "pdf" ? "PDF" : "PNG or JPG"}, so it can't be previewed.` });
        }
        setBytes(r.bytes);
        setState({ s: "opening" });
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setState(e instanceof PreviewError ? { s: "error", kind: e.kind, message: e.message } : { s: "error", kind: "server", message: "Something went wrong loading this document. Try again." });
      }
    })();
    return () => ac.abort();
  }, [source.previewUrl, attempt]);

  const onFailed = useCallback((message: string, retryable: boolean) => setState({ s: "error", kind: retryable ? "render" : "broken", message }), []);
  const onScale = useCallback((v: number) => setScale(v), []);
  const step = (dir: 1 | -1) => {
    const next = dir > 0 ? ZOOMS.find((z) => z > scale + 0.01) : [...ZOOMS].reverse().find((z) => z < scale - 0.01);
    if (next) setZoom(next);
  };
  const go = (p: number) => setGoTo({ page: Math.max(1, Math.min(pages, p)), seq: Date.now() });
  const retryNow = () => {
    setState({ s: "loading", loaded: 0, total: null });
    setBytes(null);
    setPages(0);
    setAttempt((a) => a + 1);
  };
  // Keyboard zoom: + and - step, 0 fits to width.
  const root = useRef<HTMLDivElement>(null);
  const stepRef = useRef(step);
  useEffect(() => {
    stepRef.current = step;
  });
  useEffect(() => {
    // On the document while the viewer is open: focus can fall to <body> when
    // a zoom button becomes disabled at its limit.
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "+" || e.key === "=") stepRef.current(1);
      else if (e.key === "-") stepRef.current(-1);
      else if (e.key === "0") setZoom("fit");
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const title = info?.fileName ?? source.title ?? "Document";
  const viewing = state.s === "opening" || state.s === "ready";
  const showZoom = viewing && kind !== null && kind !== "unsupported";
  const download = source.downloadUrl ? (
    <Button asChild variant="outline" size="sm" className="min-h-11 sm:min-h-8">
      <a href={source.downloadUrl} rel="noreferrer">
        <Download aria-hidden /> Download
      </a>
    </Button>
  ) : null;
  // In the toolbar on phones, Download is an icon (same name for screen readers).
  const toolbarDownload = source.downloadUrl ? (
    <Button asChild variant="outline" size="sm" className="size-11 p-0 sm:size-auto sm:min-h-8 sm:px-3">
      <a href={source.downloadUrl} rel="noreferrer" aria-label="Download">
        <Download aria-hidden /> <span className="hidden sm:inline">Download</span>
      </a>
    </Button>
  ) : null;
  const retry = (
    <Button size="sm" className="min-h-11 sm:min-h-8" onClick={retryNow}>
      <RotateCw aria-hidden /> Try again
    </Button>
  );

  return (
    <div ref={root} className="flex h-full min-h-0 flex-col">
      <header className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2 sm:flex-nowrap sm:px-4">
        <div className="order-1 min-w-0 flex-1">
          <Dialog.Title className="truncate text-sm font-semibold sm:text-base">{title}</Dialog.Title>
          <Dialog.Description className="text-xs text-muted-foreground">
            {[kind === "pdf" ? "PDF" : kind === "image" ? "Image" : info ? "File" : null, formatSize(info?.sizeBytes), kind === "pdf" && pages ? `${pages} ${pages === 1 ? "page" : "pages"}` : null]
              .filter(Boolean)
              .join(" · ") || "Preview"}
          </Dialog.Description>
        </div>
        <div className="order-3 flex w-full items-center justify-between gap-1 sm:order-2 sm:w-auto sm:justify-end sm:gap-1.5">
          {showZoom && kind === "pdf" && pages > 1 && (
            <div className="flex items-center gap-1" role="group" aria-label="Pages">
              <Button variant="ghost" size="icon" className="size-11 sm:size-8" onClick={() => go(page - 1)} disabled={page <= 1} aria-label="Previous page">
                <ChevronUp aria-hidden />
              </Button>
              <span className="min-w-12 text-center text-xs tabular-nums sm:min-w-20" aria-live="polite">
                <span className="sm:hidden" aria-hidden>
                  {page} / {pages}
                </span>
                <span className="sr-only sm:not-sr-only">
                  Page {page} of {pages}
                </span>
              </span>
              <Button variant="ghost" size="icon" className="size-11 sm:size-8" onClick={() => go(page + 1)} disabled={page >= pages} aria-label="Next page">
                <ChevronDown aria-hidden />
              </Button>
            </div>
          )}
          {showZoom && (
            <div className="flex items-center gap-1" role="group" aria-label="Zoom">
              <Button variant="ghost" size="icon" className="size-11 sm:size-8" onClick={() => step(-1)} disabled={scale <= ZOOMS[0] + 0.01} aria-label="Zoom out">
                <ZoomOut aria-hidden />
              </Button>
              <span className="hidden w-12 text-center text-xs tabular-nums sm:inline">{Math.round(scale * 100)}%</span>
              <Button variant="ghost" size="icon" className="size-11 sm:size-8" onClick={() => step(1)} disabled={scale >= ZOOMS.at(-1)! - 0.01} aria-label="Zoom in">
                <ZoomIn aria-hidden />
              </Button>
              <Button variant="ghost" size="icon" className="size-11 sm:size-8" onClick={() => setZoom("fit")} aria-label="Fit to width" aria-pressed={zoom === "fit"}>
                <Maximize2 aria-hidden />
              </Button>
            </div>
          )}
          {(state.s === "loading" || viewing) && toolbarDownload}
        </div>
        <Dialog.Close asChild>
          <Button variant="ghost" size="icon" className="order-2 size-11 sm:order-3 sm:size-8" aria-label="Close preview" data-autofocus>
            <X aria-hidden />
          </Button>
        </Dialog.Close>
      </header>

      <div className="relative min-h-0 flex-1">
        {state.s === "loading" && (
          <Centered>
            <Loader2 className="size-6 animate-spin text-muted-foreground" aria-hidden />
            <div className="grid w-64 gap-1" role="status" aria-live="polite">
              <progress className="upload-progress h-2 w-full" value={state.total ? state.loaded : undefined} max={state.total ?? undefined} aria-label="Loading document" />
              <p className="text-center text-sm text-muted-foreground">
                {state.total ? `Loading… ${Math.min(100, Math.round((state.loaded / state.total) * 100))}%` : "Loading…"}
              </p>
            </div>
          </Centered>
        )}

        {state.s === "error" && (
          <Centered>
            <FileWarning className="size-8 text-destructive" aria-hidden />
            <p className="max-w-md text-center text-sm" role="alert">
              {state.message}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {["network", "server", "expired", "render"].includes(state.kind) && retry}
              {state.kind === "signed_out" ? (
                <Button asChild size="sm" variant="outline" className="min-h-11 sm:min-h-8">
                  <a href="/login">Sign in</a>
                </Button>
              ) : (
                state.kind !== "not_found" && download
              )}
            </div>
          </Centered>
        )}

        {state.s === "unsupported" && (
          <Centered>
            <FileQuestion className="size-8 text-muted-foreground" aria-hidden />
            <p className="max-w-md text-center text-sm">This type of file can&apos;t be shown in CareRoster. Only PDF, PNG and JPG files can be previewed.</p>
            {download ?? <p className="text-sm text-muted-foreground">You don&apos;t have permission to download it.</p>}
          </Centered>
        )}

        {bytes && viewing && kind === "pdf" && (
          <>
            {state.s === "opening" && <Opening />}
            <div className="absolute inset-0">
              <PdfView
                bytes={bytes}
                zoom={zoom}
                goTo={goTo}
                onLoaded={(n) => {
                  setPages(n);
                  setState({ s: "ready" });
                }}
                onFailed={onFailed}
                onPageChange={setPage}
                onScaleChange={onScale}
              />
            </div>
          </>
        )}
        {bytes && viewing && kind === "image" && info && (
          <>
            {state.s === "opening" && <Opening />}
            <div className="absolute inset-0">
              <ImageView bytes={bytes} mimeType={info.mimeType} alt={title} zoom={zoom} onLoaded={() => setState({ s: "ready" })} onFailed={onFailed} onScaleChange={onScale} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-6">{children}</div>;
}

function Opening() {
  return (
    <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center" role="status">
      <span className="flex items-center gap-2 rounded-md bg-background/90 px-3 py-2 text-sm shadow">
        <Loader2 className="size-4 animate-spin" aria-hidden /> Opening…
      </span>
    </div>
  );
}
