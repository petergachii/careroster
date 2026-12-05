/**
 * A small, defensive ZIP reader for files the user picks in the browser
 * (Excel workbooks in 1.2.2, document archives in 1.2.3). No dependencies:
 * decompression uses the platform's DecompressionStream.
 *
 * Nothing in an archive is trusted:
 *  - sizes come from the central directory and are checked against limits
 *    before anything is read (count, per-file size, total size, depth);
 *  - a compression ratio above the limit marks the entry as a likely zip bomb;
 *  - while inflating, output is counted and reading stops the moment it
 *    exceeds the declared size, so a lying header can't expand further;
 *  - the CRC-32 is checked after reading;
 *  - paths are normalised and anything absolute or containing ".." is
 *    marked unsafe (paths are only ever used as labels, never to write files);
 *  - encrypted entries, unknown compression methods, ZIP64 and nested
 *    archives are refused rather than guessed at.
 */

export type ZipLimits = {
  maxEntries: number;
  maxEntryBytes: number;
  maxTotalBytes: number;
  /** Uncompressed / compressed, per entry. */
  maxRatio: number;
  /** Folder levels below the root. */
  maxDepth: number;
  maxPathLength: number;
};

export type ZipProblem = "unsafe_path" | "too_deep" | "too_large" | "suspicious_ratio" | "encrypted" | "unsupported_method";

export type ZipEntry = {
  /** Normalised path with "/" separators (a label only). */
  path: string;
  /** Last path segment. */
  name: string;
  /** Folder names above the file, root first. */
  folders: string[];
  directory: boolean;
  method: number;
  compressedSize: number;
  size: number;
  crc32: number;
  localHeaderOffset: number;
  problem: ZipProblem | null;
};

export class ZipError extends Error {}

const SIG_EOCD = 0x06054b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

async function bytesOf(blob: Blob, start: number, end: number): Promise<Uint8Array> {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

function decodeName(bytes: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

/** Normalise an archive path; null when it is absolute or climbs out. */
export function safeZipPath(raw: string): string | null {
  const p = raw.replace(/\\/g, "/");
  if (p.startsWith("/") || /^[a-zA-Z]:/.test(p) || p.includes("\0")) return null;
  const parts: string[] = [];
  for (const seg of p.split("/")) {
    if (seg === "" || seg === ".") continue;
    if (seg === "..") return null;
    parts.push(seg);
  }
  return parts.join("/") + (p.endsWith("/") && parts.length ? "/" : "");
}

/** Read the archive's directory (no file contents). */
export async function readZipDirectory(blob: Blob, limits: ZipLimits): Promise<ZipEntry[]> {
  if (blob.size < 22) throw new ZipError("This isn't a ZIP file.");
  const tailStart = Math.max(0, blob.size - (22 + 65_535));
  const tail = await bytesOf(blob, tailStart, blob.size);
  const tv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  let eocd = -1;
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tv.getUint32(i, true) === SIG_EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new ZipError("This isn't a ZIP file, or it is damaged.");
  const total = tv.getUint16(eocd + 10, true);
  const cdSize = tv.getUint32(eocd + 12, true);
  const cdOffset = tv.getUint32(eocd + 16, true);
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new ZipError("This archive uses the ZIP64 format, which isn't supported. Split it into smaller ZIP files.");
  }
  if (tv.getUint16(eocd + 4, true) !== 0 || tv.getUint16(eocd + 6, true) !== 0) {
    throw new ZipError("Multi-part ZIP files aren't supported.");
  }
  if (total > limits.maxEntries) {
    throw new ZipError(`The archive has ${total.toLocaleString("en-AU")} entries; the limit is ${limits.maxEntries.toLocaleString("en-AU")}.`);
  }
  if (cdOffset + cdSize > blob.size) throw new ZipError("The ZIP file is damaged (its directory is out of range).");

  const cd = await bytesOf(blob, cdOffset, cdOffset + cdSize);
  const v = new DataView(cd.buffer, cd.byteOffset, cd.byteLength);
  const entries: ZipEntry[] = [];
  let pos = 0;
  let declaredTotal = 0;
  for (let n = 0; n < total; n++) {
    if (pos + 46 > cd.length || v.getUint32(pos, true) !== SIG_CENTRAL) throw new ZipError("The ZIP file is damaged.");
    const flags = v.getUint16(pos + 8, true);
    const method = v.getUint16(pos + 10, true);
    const crc32 = v.getUint32(pos + 16, true);
    const compressedSize = v.getUint32(pos + 20, true);
    const size = v.getUint32(pos + 24, true);
    const nameLen = v.getUint16(pos + 28, true);
    const extraLen = v.getUint16(pos + 30, true);
    const commentLen = v.getUint16(pos + 32, true);
    const localHeaderOffset = v.getUint32(pos + 42, true);
    if (pos + 46 + nameLen > cd.length) throw new ZipError("The ZIP file is damaged.");
    if (compressedSize === 0xffffffff || size === 0xffffffff || localHeaderOffset === 0xffffffff) {
      throw new ZipError("This archive uses the ZIP64 format, which isn't supported. Split it into smaller ZIP files.");
    }
    const rawName = decodeName(cd.subarray(pos + 46, pos + 46 + nameLen));
    pos += 46 + nameLen + extraLen + commentLen;

    const safe = safeZipPath(rawName);
    const directory = rawName.endsWith("/") || rawName.endsWith("\\");
    const clean = (safe ?? rawName.replace(/\\/g, "/")).replace(/\/$/, "");
    const segs = clean.split("/").filter(Boolean);
    let problem: ZipProblem | null = null;
    if (safe === null || rawName.length > limits.maxPathLength) problem = "unsafe_path";
    else if (segs.length - 1 > limits.maxDepth) problem = "too_deep";
    else if (!directory && flags & 1) problem = "encrypted";
    else if (!directory && method !== 0 && method !== 8) problem = "unsupported_method";
    else if (!directory && size > limits.maxEntryBytes) problem = "too_large";
    else if (!directory && compressedSize > 0 && size / compressedSize > limits.maxRatio && size > 1_000_000) problem = "suspicious_ratio";
    else if (!directory && method === 0 && size !== compressedSize) problem = "unsupported_method";
    if (!directory && !problem) declaredTotal += size;

    entries.push({
      path: clean,
      name: segs[segs.length - 1] ?? "",
      folders: segs.slice(0, -1),
      directory,
      method,
      compressedSize,
      size,
      crc32,
      localHeaderOffset,
      problem,
    });
  }
  if (declaredTotal > limits.maxTotalBytes) {
    throw new ZipError(`The files in this archive add up to more than ${Math.round(limits.maxTotalBytes / 1_048_576)} MB. Split it into smaller ZIP files.`);
  }
  return entries;
}

let crcTable: Uint32Array | null = null;
export function crc32(data: Uint8Array, crc = 0): number {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[i] = c >>> 0;
    }
  }
  let c = ~crc >>> 0;
  for (let i = 0; i < data.length; i++) c = crcTable[(c ^ data[i]) & 0xff] ^ (c >>> 8);
  return ~c >>> 0;
}

/** Read one entry's contents, enforcing its declared size and checking its CRC. */
export async function readZipEntry(blob: Blob, entry: ZipEntry): Promise<Uint8Array> {
  if (entry.directory || entry.problem) throw new ZipError(`${entry.path} can't be read.`);
  const header = await bytesOf(blob, entry.localHeaderOffset, entry.localHeaderOffset + 30);
  const hv = new DataView(header.buffer, header.byteOffset, header.byteLength);
  if (header.length < 30 || hv.getUint32(0, true) !== SIG_LOCAL) throw new ZipError("The ZIP file is damaged.");
  const start = entry.localHeaderOffset + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
  if (start + entry.compressedSize > blob.size) throw new ZipError("The ZIP file is damaged.");
  const compressed = blob.slice(start, start + entry.compressedSize);

  let out: Uint8Array;
  if (entry.method === 0) {
    out = new Uint8Array(await compressed.arrayBuffer());
  } else {
    const reader = compressed.stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
    out = new Uint8Array(entry.size);
    let filled = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (filled + value.length > entry.size) {
          throw new ZipError(`${entry.path} is larger than the archive says. It was not read.`);
        }
        out.set(value, filled);
        filled += value.length;
      }
    } catch (e) {
      await reader.cancel().catch(() => {});
      if (e instanceof ZipError) throw e;
      throw new ZipError(`${entry.path} is damaged and couldn't be read.`);
    }
    if (filled !== entry.size) throw new ZipError(`${entry.path} is damaged (wrong size).`);
  }
  if (crc32(out) !== entry.crc32) throw new ZipError(`${entry.path} is damaged (checksum mismatch).`);
  return out;
}
