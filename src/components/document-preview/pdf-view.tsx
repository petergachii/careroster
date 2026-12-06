"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** Scrollable regions must be reachable by keyboard (WCAG 2.1.1). */
const SCROLL_TAB_INDEX = 0;
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from "pdfjs-dist";

/**
 * Renders a PDF with PDF.js, self-hosted (no third-party code or network
 * calls). Loaded only when a PDF is previewed.
 *
 * - Pages are drawn only when they're on or near the screen; pages far away
 *   give their canvas memory back, so long documents stay light.
 * - Canvas resolution follows the screen (at most 2× and 16 million pixels a
 *   page, within mobile browsers' canvas limits).
 * - Each page carries a text layer: real, selectable text that screen
 *   readers can read.
 * - Hardened options: no WebAssembly (the CSP stays without
 *   'wasm-unsafe-eval'), no XFA forms, no scripting, and a cap on image size.
 *   PDF.js 6 contains no eval at all.
 */

export type PdfViewProps = {
  bytes: Uint8Array;
  /** "fit" = fit the page width to the viewer. */
  zoom: number | "fit";
  onLoaded: (pages: number) => void;
  /** retryable: false when trying again can't help (password, damaged file). */
  onFailed: (message: string, retryable: boolean) => void;
  onPageChange: (page: number) => void;
  onScaleChange?: (scale: number) => void;
  /** Change seq to scroll to page n. */
  goTo?: { page: number; seq: number };
};

type Size = { w: number; h: number };
const MAX_DPR = 2;
const MAX_CANVAS_PIXELS = 16_000_000;
const KEEP_AROUND = 4; // pages either side of the visible ones that stay drawn

let configured = false;
async function pdfjs() {
  const lib = await import("pdfjs-dist");
  if (!configured) {
    lib.GlobalWorkerOptions.workerSrc = `/pdfjs/${lib.version}/pdf.worker.min.mjs`;
    configured = true;
  }
  return lib;
}

function friendly(e: unknown): string {
  const name = (e as { name?: string })?.name;
  if (name === "PasswordException") return "This PDF is password-protected, so it can't be previewed. Download it and open it with the password.";
  if (name === "InvalidPDFException") return "This PDF is damaged or isn't really a PDF, so it can't be previewed.";
  return "This PDF couldn't be displayed. Download it to open it in another app.";
}

export default function PdfView({ bytes, zoom, onLoaded, onFailed, onPageChange, onScaleChange, goTo }: PdfViewProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = useState<Size[]>([]);
  const [width, setWidth] = useState(0);
  const [visible, setVisible] = useState<Set<number>>(new Set([0]));
  const pageEls = useRef<(HTMLDivElement | null)[]>([]);
  const rendered = useRef(new Map<number, number>()); // page index -> scale drawn at
  const tasks = useRef(new Map<number, RenderTask>());
  const cb = useRef({ onLoaded, onFailed, onPageChange, onScaleChange });
  useLayoutEffect(() => {
    cb.current = { onLoaded, onFailed, onPageChange, onScaleChange };
  });

  // Open the document.
  useEffect(() => {
    let cancelled = false;
    let loading: { destroy(): Promise<void> } | null = null;
    const pending = tasks.current;
    const drawn = rendered.current;
    (async () => {
      try {
        const lib = await pdfjs();
        const base = `/pdfjs/${lib.version}`;
        const task = lib.getDocument({
          data: bytes.slice(), // the worker takes ownership of what it's given
          useWasm: false,
          wasmUrl: `${base}/wasm/`,
          cMapUrl: `${base}/cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${base}/standard_fonts/`,
          iccUrl: `${base}/iccs/`,
          enableXfa: false,
          maxImageSize: 64 * 1024 * 1024,
          stopAtErrors: false,
        });
        loading = task;
        const loaded = await task.promise;
        if (cancelled) return;
        // Page sizes up front (cheap: no drawing) so the scroll height is right.
        const first = await loaded.getPage(1);
        const v = first.getViewport({ scale: 1 });
        const all: Size[] = Array.from({ length: loaded.numPages }, () => ({ w: v.width, h: v.height }));
        setSizes(all);
        setDoc(loaded);
        cb.current.onLoaded(loaded.numPages);
        // Refine sizes for documents with mixed page sizes, in the background.
        for (let i = 2; i <= Math.min(loaded.numPages, 500) && !cancelled; i++) {
          const p = await loaded.getPage(i);
          const pv = p.getViewport({ scale: 1 });
          if (Math.abs(pv.width - v.width) > 1 || Math.abs(pv.height - v.height) > 1) {
            setSizes((s) => s.map((x, j) => (j === i - 1 ? { w: pv.width, h: pv.height } : x)));
          }
        }
      } catch (e) {
        if (!cancelled) {
          const name = (e as { name?: string })?.name;
          cb.current.onFailed(friendly(e), name !== "PasswordException" && name !== "InvalidPDFException");
        }
      }
    })();
    return () => {
      cancelled = true;
      for (const t of pending.values()) t.cancel();
      pending.clear();
      drawn.clear();
      void loading?.destroy();
    };
  }, [bytes]);

  // Viewer width (fit-to-width follows it).
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, []);

  const baseWidth = sizes[0]?.w ?? 600;
  const scale = zoom === "fit" ? Math.max(0.25, Math.min(4, (width - 32) / baseWidth)) : zoom;
  useEffect(() => cb.current.onScaleChange?.(scale), [scale]);

  // Which pages are on (or near) the screen.
  useEffect(() => {
    const root = scroller.current;
    if (!root || !sizes.length) return;
    const io = new IntersectionObserver(
      (entries) => {
        setVisible((prev) => {
          const next = new Set(prev);
          for (const e of entries) {
            const i = Number((e.target as HTMLElement).dataset.index);
            if (e.isIntersecting) next.add(i);
            else next.delete(i);
          }
          return next;
        });
      },
      { root, rootMargin: "100% 0px" },
    );
    pageEls.current.forEach((el) => el && io.observe(el));
    return () => io.disconnect();
  }, [sizes.length]);

  // Draw the pages that should be drawn; free the ones far away.
  useEffect(() => {
    if (!doc || !visible.size) return;
    const lo = Math.max(0, Math.min(...visible) - KEEP_AROUND);
    const hi = Math.min(doc.numPages - 1, Math.max(...visible) + KEEP_AROUND);
    for (const [i] of rendered.current) {
      if (i < lo || i > hi) {
        tasks.current.get(i)?.cancel();
        tasks.current.delete(i);
        rendered.current.delete(i);
        const el = pageEls.current[i];
        const canvas = el?.querySelector("canvas");
        if (canvas) {
          canvas.width = 0;
          canvas.height = 0;
        }
        el?.querySelector(".textLayer")?.replaceChildren();
        el?.removeAttribute("data-drawn");
      }
    }
    let cancelled = false;
    (async () => {
      const lib = await pdfjs();
      for (const i of [...visible].sort((a, b) => a - b)) {
        if (cancelled || rendered.current.get(i) === scale) continue;
        const el = pageEls.current[i];
        if (!el) continue;
        let page: PDFPageProxy;
        try {
          page = await doc.getPage(i + 1);
        } catch {
          continue;
        }
        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
        const ratio = Math.min(dpr, Math.sqrt(MAX_CANVAS_PIXELS / (viewport.width * viewport.height)));
        const canvas = el.querySelector("canvas") as HTMLCanvasElement;
        const text = el.querySelector(".textLayer") as HTMLDivElement;
        tasks.current.get(i)?.cancel();
        canvas.width = Math.floor(viewport.width * ratio);
        canvas.height = Math.floor(viewport.height * ratio);
        const task = page.render({ canvas, viewport, transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined });
        tasks.current.set(i, task);
        try {
          await task.promise;
          rendered.current.set(i, scale);
          el.dataset.drawn = "1";
          text.replaceChildren();
          text.style.setProperty("--total-scale-factor", String(scale));
          const layer = new lib.TextLayer({ textContentSource: page.streamTextContent(), container: text, viewport });
          await layer.render();
        } catch (e) {
          if ((e as { name?: string })?.name !== "RenderingCancelledException") rendered.current.delete(i);
        } finally {
          if (tasks.current.get(i) === task) tasks.current.delete(i);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [doc, visible, scale]);

  // Current page: the one crossing the middle of the viewer.
  useEffect(() => {
    const root = scroller.current;
    if (!root || !sizes.length) return;
    const onScroll = () => {
      const mid = root.scrollTop + root.clientHeight / 2;
      let page = 1;
      for (let i = 0; i < pageEls.current.length; i++) {
        const el = pageEls.current[i];
        if (el && el.offsetTop <= mid) page = i + 1;
        else break;
      }
      cb.current.onPageChange(page);
    };
    root.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    return () => root.removeEventListener("scroll", onScroll);
  }, [sizes.length]);

  useEffect(() => {
    if (!goTo) return;
    pageEls.current[goTo.page - 1]?.scrollIntoView({ block: "start" });
  }, [goTo]);

  return (
    <div ref={scroller} className="h-full overflow-auto bg-muted/60 p-4" role="region" tabIndex={SCROLL_TAB_INDEX} aria-label="Document pages">
      <div className="mx-auto flex w-max min-w-full flex-col items-center gap-4">
        {sizes.map((s, i) => (
          <div
            key={i}
            ref={(el) => {
              pageEls.current[i] = el;
            }}
            data-index={i}
            role="group"
            aria-label={`Page ${i + 1} of ${sizes.length}`}
            className="relative bg-white shadow-sm"
            style={{ width: Math.floor(s.w * scale), height: Math.floor(s.h * scale) }}
          >
            <canvas width={0} height={0} className="absolute inset-0 size-full" aria-hidden />
            <div className="textLayer" />
          </div>
        ))}
      </div>
    </div>
  );
}
