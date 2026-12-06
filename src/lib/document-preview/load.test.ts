import { describe, expect, it, vi } from "vitest";
import { contentMatches, fetchFileBytes, loadPreview, MAX_PREVIEW_BYTES, PreviewError, previewKind, type PreviewInfo } from "./load";

const info = (n: number, size: number | null = 8): PreviewInfo => ({ url: `https://store.test/f${n}`, expiresAt: "2026-12-06T00:05:00Z", fileName: "a.pdf", mimeType: "application/pdf", sizeBytes: size });
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const bytes = (s: string, status = 200) => new Response(new TextEncoder().encode(s), { status, headers: { "content-length": String(s.length) } });

describe("previewKind", () => {
  it("previews PDFs and PNG/JPG images; everything else is unsupported", () => {
    expect(previewKind("application/pdf", "x.pdf")).toBe("pdf");
    expect(previewKind("image/jpeg", "x.jpeg")).toBe("image");
    expect(previewKind("image/png", "x")).toBe("image");
    expect(previewKind("", "scan.JPG")).toBe("image");
    expect(previewKind("image/svg+xml", "x.svg")).toBe("unsupported");
    expect(previewKind("application/msword", "x.doc")).toBe("unsupported");
  });
  it("checks the content really is that type", () => {
    expect(contentMatches("pdf", new TextEncoder().encode("\n\n%PDF-1.7 ..."))).toBe(true);
    expect(contentMatches("pdf", new TextEncoder().encode("<html>"))).toBe(false);
    expect(contentMatches("image", new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(true);
    expect(contentMatches("image", new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(contentMatches("image", new TextEncoder().encode("GIF89a"))).toBe(false);
  });
});

describe("loadPreview", () => {
  it("asks for a link, then reads the file with progress", async () => {
    const f = vi.fn().mockResolvedValueOnce(json(info(1))).mockResolvedValueOnce(bytes("%PDF-1.7"));
    const progress: number[] = [];
    const r = await loadPreview("/documents/d/preview", { fetchImpl: f, onProgress: (l) => progress.push(l) });
    expect(new TextDecoder().decode(r.bytes)).toBe("%PDF-1.7");
    expect(progress.at(-1)).toBe(8);
    expect(f.mock.calls[0][0]).toBe("/documents/d/preview");
    expect(f.mock.calls[1][1]).toMatchObject({ credentials: "omit", referrerPolicy: "no-referrer", cache: "no-store" });
  });

  it("renews an expired link once, marked as a renewal", async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(json(info(1)))
      .mockResolvedValueOnce(json({ error: "InvalidJWT", message: '"exp" claim timestamp check failed' }, 400))
      .mockResolvedValueOnce(json(info(2)))
      .mockResolvedValueOnce(bytes("%PDF-1.7"));
    const r = await loadPreview("/documents/d/preview", { fetchImpl: f });
    expect(r.info.url).toBe("https://store.test/f2");
    expect(f.mock.calls[2][0]).toBe("/documents/d/preview?refresh=1");
  });

  it("gives up after a second expired link", async () => {
    const f = vi.fn().mockResolvedValueOnce(json(info(1))).mockResolvedValueOnce(json({}, 400)).mockResolvedValueOnce(json(info(2))).mockResolvedValueOnce(json({}, 400));
    await expect(loadPreview("/x", { fetchImpl: f })).rejects.toMatchObject({ kind: "expired" });
  });

  it("reports no access, signed out, empty files and server errors distinctly", async () => {
    await expect(loadPreview("/x", { fetchImpl: vi.fn().mockResolvedValue(new Response("Not found", { status: 404 })) })).rejects.toMatchObject({ kind: "not_found" });
    await expect(loadPreview("/x", { fetchImpl: vi.fn().mockResolvedValue(new Response("", { status: 401 })) })).rejects.toMatchObject({ kind: "signed_out" });
    await expect(loadPreview("/x", { fetchImpl: vi.fn().mockResolvedValue(json(info(1, 0))) })).rejects.toMatchObject({ kind: "empty" });
    await expect(loadPreview("/x", { fetchImpl: vi.fn().mockResolvedValue(new Response("boom", { status: 500 })) })).rejects.toMatchObject({ kind: "server" });
    await expect(loadPreview("/x", { fetchImpl: vi.fn().mockRejectedValue(new TypeError("Failed to fetch")) })).rejects.toMatchObject({ kind: "network" });
  });

  it("refuses files larger than the preview limit before and while reading", async () => {
    const big = new Response("x", { headers: { "content-length": String(MAX_PREVIEW_BYTES + 1) } });
    await expect(fetchFileBytes("u", { fetchImpl: vi.fn().mockResolvedValue(big) })).rejects.toBeInstanceOf(PreviewError);
    const stream = new ReadableStream({
      start(c) {
        c.enqueue(new Uint8Array(MAX_PREVIEW_BYTES));
        c.enqueue(new Uint8Array(10));
        c.close();
      },
    });
    await expect(fetchFileBytes("u", { fetchImpl: vi.fn().mockResolvedValue(new Response(stream)) })).rejects.toMatchObject({ kind: "too_large" });
  });

  it("can be cancelled", async () => {
    const ac = new AbortController();
    const f = vi.fn().mockImplementation((_u, init: RequestInit) => new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")))));
    const p = loadPreview("/x", { fetchImpl: f, signal: ac.signal });
    ac.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
  });
});
