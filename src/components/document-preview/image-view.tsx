"use client";

import { useEffect, useMemo, useRef, useState } from "react";

const SCROLL_TAB_INDEX = 0;

/** Shows a PNG or JPG from memory (an object URL that is released on close). */
export default function ImageView({ bytes, mimeType, alt, zoom, onLoaded, onFailed, onScaleChange }: {
  bytes: Uint8Array;
  mimeType: string;
  alt: string;
  zoom: number | "fit";
  onLoaded: () => void;
  onFailed: (message: string, retryable: boolean) => void;
  onScaleChange?: (scale: number) => void;
}) {
  const url = useMemo(() => URL.createObjectURL(new Blob([bytes as BlobPart], { type: mimeType })), [bytes, mimeType]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const fit = natural ? Math.min(1, (width - 32) / natural.w) : 1;
  const scale = zoom === "fit" ? fit : zoom;
  useEffect(() => onScaleChange?.(scale), [scale, onScaleChange]);
  return (
    <div ref={box} className="h-full overflow-auto bg-muted/60 p-4" role="region" tabIndex={SCROLL_TAB_INDEX} aria-label="Image">
      {/* eslint-disable-next-line @next/next/no-img-element -- a private file held in memory, not a static asset */}
      <img
        src={url}
        alt={alt}
        className="mx-auto max-w-none bg-white shadow-sm"
        style={natural ? { width: Math.round(natural.w * scale), height: Math.round(natural.h * scale) } : { maxWidth: "100%" }}
        onLoad={(e) => {
          setNatural({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight });
          onLoaded();
        }}
        onError={() => onFailed("This image is damaged or isn't really a PNG or JPG, so it can't be previewed.", false)}
      />
    </div>
  );
}
