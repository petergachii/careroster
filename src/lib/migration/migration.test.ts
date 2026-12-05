import { describe, expect, it } from "vitest";
import { blob, makeZip } from "../../../tests/helpers/zip";
import { csvCell, decodeText, parseCsv, toCsv } from "./csv";
import { missingRequired, suggestMapping, toTemplate, unmappedColumns, wordSimilarity } from "./mapping";
import { dateStyles, isDateFormat, openWorkbook, serialToDate, sharedStrings, sheetRows } from "./xlsx";
import { readZipDirectory, readZipEntry, safeZipPath, type ZipLimits } from "./zip";

const LIMITS: ZipLimits = { maxEntries: 10, maxEntryBytes: 5_000_000, maxTotalBytes: 6_000_000, maxRatio: 100, maxDepth: 3, maxPathLength: 200 };

describe("CSV", () => {
  it("handles quotes, embedded separators and new lines, CRLF, BOM and blank rows", () => {
    const text = '\uFEFFName,Notes\r\n"Lee, Ann","said ""hi""\nthen left"\r\n\r\n,\r\nBob,x';
    expect(parseCsv(decodeText(new TextEncoder().encode(text)))).toEqual([
      ["Name", "Notes"],
      ["Lee, Ann", 'said "hi"\nthen left'],
      ["Bob", "x"],
    ]);
  });
  it("detects semicolons and tabs", () => {
    expect(parseCsv("a;b\n1;2")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseCsv("a\tb\n1\t2")).toEqual([["a", "b"], ["1", "2"]]);
  });
  it("reads Windows-1252 files from older Excel", () => {
    expect(decodeText(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBe("Café");
  });
  it("neutralises formulas in downloaded files", () => {
    expect(csvCell("=HYPERLINK(\"x\")")).toBe("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(csvCell("+61400")).toBe("'+61400");
    expect(toCsv([["a", "-1"]])).toBe("\uFEFFa,'-1\r\n");
  });
});

describe("safe ZIP reading", () => {
  it("reads stored and deflated entries and checks the CRC", async () => {
    const zip = makeZip([{ name: "a.txt", data: "hello hello hello" }, { name: "dir/", store: true }, { name: "dir/b.txt", data: "b", store: true }]);
    const entries = await readZipDirectory(blob(zip), LIMITS);
    expect(entries.map((e) => [e.path, e.directory, e.problem])).toEqual([["a.txt", false, null], ["dir", true, null], ["dir/b.txt", false, null]]);
    expect(entries[2].folders).toEqual(["dir"]);
    expect(new TextDecoder().decode(await readZipEntry(blob(zip), entries[0]))).toBe("hello hello hello");
  });

  it("marks path traversal, absolute paths and deep nesting as unsafe and won't read them", async () => {
    expect(safeZipPath("../../etc/passwd")).toBeNull();
    expect(safeZipPath("/etc/passwd")).toBeNull();
    expect(safeZipPath("C:\\Windows\\x")).toBeNull();
    expect(safeZipPath("a/./b\\c.pdf")).toBe("a/b/c.pdf");
    const zip = makeZip([{ name: "../evil.pdf", data: "x" }, { name: "/abs.pdf", data: "x" }, { name: "a/b/c/d/e.pdf", data: "x" }]);
    const entries = await readZipDirectory(blob(zip), LIMITS);
    expect(entries.map((e) => e.problem)).toEqual(["unsafe_path", "unsafe_path", "too_deep"]);
    await expect(readZipEntry(blob(zip), entries[0])).rejects.toThrow(/can't be read/);
  });

  it("stops zip bombs: ratio, declared totals, and output larger than declared", async () => {
    const zeros = new Uint8Array(4_000_000);
    const bomb = await readZipDirectory(blob(makeZip([{ name: "zeros.pdf", data: zeros }])), LIMITS);
    expect(bomb[0].problem).toBe("suspicious_ratio");
    await expect(readZipDirectory(blob(makeZip([{ name: "a", data: "x", declaredSize: 4_000_000 }, { name: "b", data: "x", declaredSize: 4_000_000 }])), { ...LIMITS, maxRatio: 1e9 })).rejects.toThrow(/add up to more than/);
    const tooBig = await readZipDirectory(blob(makeZip([{ name: "big.pdf", data: "x", declaredSize: 9_000_000 }])), LIMITS);
    expect(tooBig[0].problem).toBe("too_large");
    // The header claims 10 bytes but 5 KB come out: reading stops.
    const liar = makeZip([{ name: "liar.txt", data: "a".repeat(5000), declaredSize: 10 }]);
    const [entry] = await readZipDirectory(blob(liar), LIMITS);
    await expect(readZipEntry(blob(liar), entry)).rejects.toThrow(/larger than the archive says/);
  });

  it("refuses encrypted entries, unknown methods, too many entries and non-ZIP files", async () => {
    const entries = await readZipDirectory(blob(makeZip([{ name: "s.pdf", data: "x", flags: 1 }, { name: "m.pdf", data: "x", store: true, method: 12 }])), LIMITS);
    expect(entries.map((e) => e.problem)).toEqual(["encrypted", "unsupported_method"]);
    const many = makeZip(Array.from({ length: 11 }, (_, i) => ({ name: `${i}.txt`, data: "x" })));
    await expect(readZipDirectory(blob(many), LIMITS)).rejects.toThrow(/11 entries; the limit is 10/);
    await expect(readZipDirectory(blob(new TextEncoder().encode("not a zip file at all, just text")), LIMITS)).rejects.toThrow(/isn't a ZIP/);
  });

  it("detects corrupted data", async () => {
    const zip = makeZip([{ name: "a.txt", data: "abcdefgh", store: true }]);
    zip[30 + 5] = 0x5a; // change a byte of the stored data
    const [entry] = await readZipDirectory(blob(zip), LIMITS);
    await expect(readZipEntry(blob(zip), entry)).rejects.toThrow(/checksum/);
  });
});

describe("Excel", () => {
  const styles = `<styleSheet><numFmts><numFmt numFmtId="164" formatCode="dd/mm/yyyy"/><numFmt numFmtId="165" formatCode="0.00"/></numFmts>
    <cellXfs count="4"><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>`;
  it("knows which formats are dates", () => {
    expect(isDateFormat("dd/mm/yyyy")).toBe(true);
    expect(isDateFormat('[$-409]d mmm yy;@')).toBe(true);
    expect(isDateFormat("0.00")).toBe(false);
    expect(isDateFormat('"Day" 0')).toBe(false);
    expect([...dateStyles(styles)]).toEqual([1, 2]);
    expect(serialToDate(45351)).toBe("2024-02-29");
    expect(serialToDate(0, true)).toBe("1904-01-01");
  });

  it("reads shared and inline strings, numbers, booleans and dates, keeping column positions", () => {
    const strings = sharedStrings('<sst><si><t>Name</t></si><si><r><t>Lee &amp; </t></r><r><t xml:space="preserve">Co</t></r><rPh><t>ignored</t></rPh></si><si/></sst>');
    expect(strings).toEqual(["Name", "Lee & Co", ""]);
    const xml = `<worksheet><sheetData>
      <row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Start</t></is></c></row>
      <row r="2"/>
      <row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3"><v>0412345678</v></c><c r="C3" s="2"><v>45351</v></c><c r="D3" t="b"><v>1</v></c><c r="E3" s="3"><v>1.5</v></c></row>
    </sheetData></worksheet>`;
    expect(sheetRows(xml, strings, dateStyles(styles))).toEqual([
      ["Name", "", "Start"],
      ["Lee & Co", "0412345678", "2024-02-29", "TRUE", "1.5"],
    ]);
  });

  it("opens a real workbook structure and lists its sheets", async () => {
    const zip = makeZip([
      { name: "xl/workbook.xml", data: '<workbook><sheets><sheet name="Staff &amp; contractors" sheetId="1" r:id="rId1"/><sheet name="Other" sheetId="2" r:id="rId2"/></sheets></workbook>' },
      { name: "xl/_rels/workbook.xml.rels", data: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>' },
      { name: "xl/worksheets/sheet1.xml", data: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c></row><row r="2"><c r="A2" s="1"><v>45000</v></c></row></sheetData></worksheet>' },
      { name: "xl/worksheets/sheet2.xml", data: '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>B</t></is></c></row></sheetData></worksheet>' },
      { name: "xl/sharedStrings.xml", data: "<sst><si><t>Start date</t></si></sst>" },
      { name: "xl/styles.xml", data: styles },
    ]);
    const wb = await openWorkbook(blob(zip));
    expect(wb.sheets.map((s) => s.name)).toEqual(["Staff & contractors", "Other"]);
    expect(await wb.read("Staff & contractors")).toEqual([["Start date"], ["2023-03-15"]]);
    expect(await wb.read("Other")).toEqual([["B"]]);
    await expect(openWorkbook(blob(makeZip([{ name: "word/document.xml", data: "<x/>" }])))).rejects.toThrow(/isn't an Excel/);
  });
});

describe("mapping suggestions", () => {
  const header = ["Staff ID", "Given Name", "Surname", "Contact", "Mobile Number", "Post Code", "Commencement", "Favourite colour", "first_name"];
  const samples = [["1", "Ann", "Lee", "ann@x.au", "0412", "3000", "1/1/2020", "red", ""], ["2", "Bob", "Ng", "bob@x.au", "", "", "", "", ""], ["3", "C", "D", "c@x.au", "", "", "", "", ""]];

  it("prefers exact, then common names, then similar words, then values, and records why", () => {
    const m = suggestMapping("employees", header, samples);
    expect(m.first_name).toMatchObject({ column: 8, method: "exact", confidence: 1, confirmed: true });
    expect(m.last_name).toMatchObject({ column: 2, method: "synonym", confidence: 0.9, confirmed: true });
    expect(m.source_reference).toMatchObject({ column: 0, method: "synonym" });
    expect(m.phone).toMatchObject({ column: 4, method: "synonym" });
    expect(m.postcode).toMatchObject({ column: 5, method: "normalised", confidence: 0.95 });
    expect(m.commencement_date).toMatchObject({ column: 6, method: "similar", confirmed: false });
    expect(m.commencement_date.confidence).toBeLessThan(0.9);
    expect(m.email).toMatchObject({ column: 3, method: "content", confidence: 0.8, confirmed: false });
    // "Given Name" lost first_name to the exact heading and isn't reused.
    expect(Object.values(m).filter((x) => x.column === 1)).toHaveLength(0);
    expect(unmappedColumns(header, m)).toEqual([1, 7]);
  });

  it("uses a template's headings first and reports missing required fields", () => {
    const m = suggestMapping("participants", ["Client", "Name", "Family", "Born"], [], { first_name: "name", last_name: "Family", date_of_birth: "born" });
    expect(m.first_name).toMatchObject({ column: 1, method: "template", confidence: 1 });
    expect(m.date_of_birth).toMatchObject({ column: 3, method: "template" });
    expect(missingRequired("participants", {})).toEqual(["First name", "Last name", "Date of birth"]);
    expect(toTemplate(["Client", "Name"], { source_reference: { column: 0, method: "manual", confidence: 1, confirmed: true } })).toEqual({ source_reference: "Client" });
  });

  it("measures word overlap sensibly", () => {
    expect(wordSimilarity("Employee No.", "employee number")).toBe(1);
    expect(wordSimilarity("Addr Line 1", "address line 1")).toBe(1);
    expect(wordSimilarity("Favourite colour", "first name")).toBe(0);
  });
});

describe("document archives", () => {
  it("lists files with their sizes and checksums, keeps unsafe ones flagged, and reads a manifest", async () => {
    const { readArchive, manifestColumns } = await import("./archive");
    const zip = makeZip([
      { name: "manifest.csv", data: "File,Employee ID,Document type,Expiry date\nJane Smith/cpr.pdf,EMP001,CPR certificate,1/2/2027\n" },
      { name: "Jane Smith/", store: true },
      { name: "Jane Smith/cpr.pdf", data: "%PDF-1.7 test" },
      { name: "../escape.pdf", data: "%PDF-1.7" },
    ]);
    const a = await readArchive(blob(zip));
    expect(a.manifestName).toBe("manifest.csv");
    expect(a.entries.map((e) => [e.path, e.problem])).toEqual([["Jane Smith/cpr.pdf", null], ["../escape.pdf", "unsafe_path"]]);
    expect(a.entries[0].manifest).toEqual({ employee: "EMP001", category: "CPR certificate", issued_on: undefined, expires_on: "1/2/2027", reference_number: undefined });
    expect(a.fingerprint).toMatch(/^\d+:4:[0-9a-f]+$/);
    expect(manifestColumns(["Name", "Expiry"])).toBeNull();
  });
});
