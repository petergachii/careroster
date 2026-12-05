"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileSpreadsheet, Loader2 } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { FormField } from "@/components/ui/form-field";
import { Input, NativeSelect } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { decodeText, parseCsv } from "@/lib/migration/csv";
import { ENTITY_LABELS, MIGRATION_ENTITIES, type MigrationEntity } from "@/lib/migration/fields";
import { openWorkbook, WorkbookError, type Workbook } from "@/lib/migration/xlsx";
import { addRows, createBatch, finishUpload } from "../actions";

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_ROWS = 5000;
const CHUNK_ROWS = 500;
const CHUNK_BYTES = 700_000;

type Parsed = { header: string[]; rows: string[][] };

const columnLetter = (i: number) => {
  let s = "";
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

/** First row = headings. Rows wider than the headings get extra named columns, so no value is dropped. */
export function toTable(all: string[][]): Parsed {
  const [first = [], ...rest] = all;
  const width = Math.max(first.length, ...rest.map((r) => r.length));
  const header = Array.from({ length: width }, (_, i) => (first[i] ?? "").trim() || `Column ${columnLetter(i)} (no heading)`);
  const rows = rest.map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ""));
  return { header, rows };
}

/** Split rows into chunks under both a row and a size limit. */
function chunks(rows: string[][]): string[][][] {
  const out: string[][][] = [];
  let cur: string[][] = [];
  let size = 0;
  for (const r of rows) {
    const s = JSON.stringify(r).length;
    if (cur.length && (cur.length >= CHUNK_ROWS || size + s > CHUNK_BYTES)) {
      out.push(cur);
      cur = [];
      size = 0;
    }
    cur.push(r);
    size += s;
  }
  if (cur.length) out.push(cur);
  return out;
}

export function UploadForm({ entities }: { entities: MigrationEntity[] }) {
  const router = useRouter();
  const [entity, setEntity] = useState<MigrationEntity>(entities[0]);
  const [file, setFile] = useState<File | null>(null);
  const [workbook, setWorkbook] = useState<Workbook | null>(null);
  const [sheet, setSheet] = useState<string>("");
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [progress, setProgress] = useState<{ sent: number; total: number } | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  async function readSheet(wb: Workbook, name: string) {
    setReading(true);
    try {
      setParsed(check(toTable(await wb.read(name))));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't read that sheet.");
      setParsed(null);
    } finally {
      setReading(false);
    }
  }

  function check(p: Parsed): Parsed | null {
    if (!p.rows.length) {
      setError("The file has headings but no rows below them.");
      return null;
    }
    if (p.rows.length > MAX_ROWS) {
      setError(`The file has more than ${MAX_ROWS.toLocaleString("en-AU")} rows. Split it into smaller files and import each one.`);
      return null;
    }
    if (p.header.length > 200) {
      setError("The file has more than 200 columns.");
      return null;
    }
    if (p.rows.some((r) => r.some((c) => c.length > 1000))) {
      setError("Some cells have more than 1,000 characters. Shorten them or remove those columns.");
      return null;
    }
    return p;
  }

  async function onFile(f: File | null) {
    setError(null);
    setParsed(null);
    setWorkbook(null);
    setFile(f);
    if (!f) return;
    const ext = f.name.toLowerCase().split(".").pop();
    if (f.size > MAX_FILE_BYTES) return setError("The file is larger than 10 MB. Split it into smaller files.");
    if (ext !== "csv" && ext !== "xlsx") {
      return setError(ext === "xls" ? "Older .xls files aren't supported. In Excel, save it as .xlsx or CSV first." : "Choose a CSV or Excel (.xlsx) file.");
    }
    setReading(true);
    try {
      if (ext === "csv") {
        setParsed(check(toTable(parseCsv(decodeText(new Uint8Array(await f.arrayBuffer()))))));
      } else {
        const wb = await openWorkbook(f);
        setWorkbook(wb);
        setSheet(wb.sheets[0].name);
        await readSheet(wb, wb.sheets[0].name);
      }
    } catch (e) {
      setError(e instanceof WorkbookError ? e.message : "Couldn't read the file.");
    } finally {
      setReading(false);
    }
  }

  async function upload() {
    if (!file || !parsed) return;
    setError(null);
    const created = await createBatch({
      entity,
      fileName: file.name,
      kind: workbook ? "xlsx" : "csv",
      sheet: workbook ? sheet : null,
      header: parsed.header,
    });
    if (!created.ok || !created.id) return setError(created.error ?? "Couldn't start the import.");
    const parts = chunks(parsed.rows);
    let sent = 0;
    setProgress({ sent, total: parsed.rows.length });
    for (const part of parts) {
      let r = await addRows(created.id, sent + 1, part);
      if (!r.ok) r = await addRows(created.id, sent + 1, part); // one retry; the database ignores a repeated chunk
      if (!r.ok) {
        setProgress(null);
        return setError(`${r.error ?? "Couldn't upload the rows."} The import was kept; open it from the Migration Centre to cancel it.`);
      }
      sent += part.length;
      setProgress({ sent, total: parsed.rows.length });
    }
    const done = await finishUpload(created.id, parsed.rows.length);
    if (!done.ok) {
      setProgress(null);
      return setError(done.error ?? "Couldn't finish the upload.");
    }
    router.push(`/settings/migration/${created.id}`);
  }

  const busy = reading || progress !== null;
  return (
    <div className="grid gap-6">
      <fieldset className="grid gap-2" disabled={busy}>
        <legend className="mb-2 text-sm font-medium">What are you importing?</legend>
        <div className="flex flex-wrap gap-3">
          {MIGRATION_ENTITIES.filter((e) => entities.includes(e)).map((e) => (
            <label key={e} className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-4 has-checked:border-primary has-checked:bg-primary/5">
              <input type="radio" name="entity" value={e} checked={entity === e} onChange={() => setEntity(e)} />
              {ENTITY_LABELS[e].plural}
            </label>
          ))}
        </div>
      </fieldset>

      <FormField id="file" label="File" hint="CSV or Excel (.xlsx), up to 10 MB and 5,000 rows. The first row must hold the column headings. The file is read in your browser; only its cell values are sent to CareRoster.">
        <Input ref={inputRef} type="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" disabled={busy} onChange={(e) => onFile(e.target.files?.[0] ?? null)} className="h-auto py-2" />
      </FormField>

      {workbook && workbook.sheets.length > 1 && (
        <FormField id="sheet" label="Sheet">
          <NativeSelect
            value={sheet}
            disabled={busy}
            onChange={(e) => {
              setSheet(e.target.value);
              setError(null);
              void readSheet(workbook, e.target.value);
            }}
            className="max-w-sm"
          >
            {workbook.sheets.map((s) => (
              <option key={s.name}>{s.name}</option>
            ))}
          </NativeSelect>
        </FormField>
      )}

      {reading && (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin" aria-hidden /> Reading the file…
        </p>
      )}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {parsed && (
        <div className="grid gap-3">
          <p className="flex items-center gap-2 text-sm">
            <FileSpreadsheet className="size-4" aria-hidden />
            <span>
              <strong>{parsed.rows.length.toLocaleString("en-AU")}</strong> rows and <strong>{parsed.header.length}</strong> columns. The first rows:
            </span>
          </p>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  {parsed.header.map((h, i) => (
                    <TableHead key={i} className="whitespace-nowrap">
                      {h}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {parsed.rows.slice(0, 5).map((r, i) => (
                  <TableRow key={i}>
                    {r.map((c, j) => (
                      <TableCell key={j} className="max-w-48 truncate whitespace-nowrap">
                        {c}
                      </TableCell>
                    ))}
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {progress ? (
            <div className="grid gap-1" role="status" aria-live="polite">
              <progress className="upload-progress h-2 w-full" value={progress.sent} max={progress.total} aria-label="Upload progress" />
              <p className="text-sm text-muted-foreground">
                Uploaded {progress.sent.toLocaleString("en-AU")} of {progress.total.toLocaleString("en-AU")} rows
              </p>
            </div>
          ) : (
            <Button className="min-h-11 justify-self-start sm:min-h-9" onClick={upload} disabled={busy}>
              Upload {parsed.rows.length.toLocaleString("en-AU")} rows and choose columns
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
