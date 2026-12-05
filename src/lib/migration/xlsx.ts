/**
 * Reads the cell values of an Excel (.xlsx) workbook in the browser, using
 * the safe ZIP reader. Only what an import needs: sheet names, and each
 * sheet's cells as text. Dates (numbers with a date format) become
 * YYYY-MM-DD so they aren't mistaken for plain numbers; everything else is
 * the text Excel stored. Formulas are never evaluated: the cached result is
 * used. Legacy .xls files aren't supported (save as .xlsx or CSV).
 */
import { readZipDirectory, readZipEntry, ZipError, type ZipEntry, type ZipLimits } from "./zip";

export const XLSX_LIMITS: ZipLimits = {
  maxEntries: 2_000,
  maxEntryBytes: 80 * 1024 * 1024,
  maxTotalBytes: 200 * 1024 * 1024,
  maxRatio: 1_000,
  maxDepth: 6,
  maxPathLength: 300,
};

export class WorkbookError extends Error {}

const ENTITIES: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
export function xmlText(s: string): string {
  return s
    .replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, e: string) =>
      e[0] === "#" ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e],
    )
    .replace(/_x([0-9A-Fa-f]{4})_/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)));
}

const attr = (attrs: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(attrs)?.[1];

function texts(fragment: string): string {
  return [...fragment.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)]
    .map((m) => xmlText(m[1]))
    .join("");
}

export function sharedStrings(xml: string): string[] {
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((m) => texts(m[1] ?? ""));
}

const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57]);
export function isDateFormat(code: string): boolean {
  const c = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "").toLowerCase();
  if (c === "general" || c.trim() === "") return false;
  return /[dmyhs]/.test(c) && !/^[#0.,%e+\-\s]*$/.test(c);
}

/** Which cell styles (by index) display dates. */
export function dateStyles(stylesXml: string | null): Set<number> {
  const out = new Set<number>();
  if (!stylesXml) return out;
  const custom = new Map<number, string>();
  for (const m of stylesXml.matchAll(/<numFmt\s([^>]*?)\/?>/g)) {
    const id = Number(attr(m[1], "numFmtId"));
    const code = attr(m[1], "formatCode");
    if (code !== undefined) custom.set(id, xmlText(code));
  }
  const xfs = /<cellXfs[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml)?.[1] ?? "";
  [...xfs.matchAll(/<xf\s([^>]*?)\/?>/g)].forEach((m, i) => {
    const id = Number(attr(m[1], "numFmtId") ?? 0);
    if (BUILTIN_DATE_FORMATS.has(id) || (custom.has(id) && isDateFormat(custom.get(id)!))) out.add(i);
  });
  return out;
}

export function serialToDate(serial: number, date1904 = false): string {
  const ms = Math.round(serial * 86_400_000) + (date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30));
  const iso = new Date(ms).toISOString();
  return serial % 1 === 0 ? iso.slice(0, 10) : iso.slice(0, 16);
}

function columnIndex(ref: string): number {
  let n = 0;
  for (const ch of ref.replace(/\d+$/, "")) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** Rows of text cells from one worksheet's XML (empty rows dropped, at most maxRows). */
export function sheetRows(xml: string, strings: string[], dates: Set<number>, date1904 = false, maxRows = 5_001): string[][] {
  const rows: string[][] = [];
  for (const rm of xml.matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const cells: string[] = [];
    let next = 0;
    for (const cm of (rm[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = cm[1];
      const body = cm[2] ?? "";
      const ref = attr(a, "r");
      const col = ref ? columnIndex(ref) : next;
      next = col + 1;
      if (col > 1_000) continue;
      const type = attr(a, "t");
      const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
      let value = "";
      if (type === "inlineStr") value = texts(body);
      else if (raw === undefined) value = "";
      else if (type === "s") value = strings[Number(raw)] ?? "";
      else if (type === "b") value = raw === "1" ? "TRUE" : "FALSE";
      else if (type === "str" || type === "e" || type === "d") value = xmlText(raw);
      else if (dates.has(Number(attr(a, "s") ?? -1)) && raw !== "" && Number.isFinite(Number(raw))) value = serialToDate(Number(raw), date1904);
      else value = xmlText(raw);
      while (cells.length < col) cells.push("");
      cells[col] = value;
    }
    if (cells.some((c) => c.trim() !== "")) rows.push(cells);
    if (rows.length >= maxRows) break;
  }
  return rows;
}

export type Workbook = {
  sheets: { name: string; path: string }[];
  read(sheet: string): Promise<string[][]>;
};

/** Open a workbook: reads the sheet list; read(sheet) returns that sheet's rows. */
export async function openWorkbook(file: Blob): Promise<Workbook> {
  let entries: ZipEntry[];
  try {
    entries = await readZipDirectory(file, XLSX_LIMITS);
  } catch (e) {
    throw new WorkbookError(e instanceof ZipError ? `This isn't a readable Excel (.xlsx) file. ${e.message}` : "This isn't a readable Excel (.xlsx) file.");
  }
  const byPath = new Map(entries.filter((e) => !e.directory && !e.problem).map((e) => [e.path.toLowerCase(), e]));
  const text = async (path: string) => {
    const e = byPath.get(path.toLowerCase());
    return e ? new TextDecoder().decode(await readZipEntry(file, e)) : null;
  };
  const workbook = await text("xl/workbook.xml");
  if (!workbook) throw new WorkbookError("This isn't an Excel (.xlsx) workbook. Older .xls files need to be saved as .xlsx or CSV first.");
  const rels = (await text("xl/_rels/workbook.xml.rels")) ?? "";
  const targets = new Map<string, string>();
  for (const m of rels.matchAll(/<Relationship\s([^>]*?)\/?>/g)) {
    const id = attr(m[1], "Id");
    const target = attr(m[1], "Target");
    if (id && target) targets.set(id, target.startsWith("/") ? target.slice(1) : `xl/${target}`.replace(/\/\.\//g, "/"));
  }
  const sheets = [...workbook.matchAll(/<sheet\s([^>]*?)\/?>/g)]
    .map((m) => ({ name: xmlText(attr(m[1], "name") ?? ""), path: targets.get(attr(m[1], "r:id") ?? "") ?? "" }))
    .filter((s) => s.name && s.path && byPath.has(s.path.toLowerCase()));
  if (!sheets.length) throw new WorkbookError("The workbook has no worksheets.");
  const date1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(workbook);

  let shared: string[] | null = null;
  let styles: Set<number> | null = null;
  return {
    sheets,
    async read(name: string) {
      const sheet = sheets.find((s) => s.name === name) ?? sheets[0];
      shared ??= sharedStrings((await text("xl/sharedStrings.xml")) ?? "");
      styles ??= dateStyles(await text("xl/styles.xml"));
      return sheetRows((await text(sheet.path)) ?? "", shared, styles, date1904);
    },
  };
}
