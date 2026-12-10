import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { toCsv } from "@/lib/migration/csv";
import { ROW_STATUS_LABELS, type RowStatus } from "@/lib/migration/status";

type Row = {
  row_number: number;
  status: RowStatus;
  raw: string[] | null;
  errors: { field: string; message: string }[];
  duplicate_reason: string | null;
  note: string | null;
};

/**
 * The rows that weren't (or won't be) imported, as a CSV with the original
 * columns plus the reason, so they can be fixed and imported again. Read as
 * the signed-in user: RLS limits it to people with data.import in this
 * organisation. Formulas in cells are neutralised.
 */
export async function GET(_req: NextRequest, ctx: RouteContext<"/settings/migration/[id]/rows">) {
  const { id } = await ctx.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse("Not found", { status: 404 });
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return new NextResponse("Sign in to download this file.", { status: 401 });
  // Downloading imported personal data is a high-impact action: it needs a
  // recent passkey check once passkeys apply to this person (the database
  // decides; the app only reads the answer).
  const { data: security } = await supabase.rpc("my_security_status");
  if ((security as { step_up_required?: boolean } | null)?.step_up_required) {
    return new NextResponse("Confirm it's you with your passkey (Settings → Migration Centre shows a Confirm button), then download again.", { status: 403 });
  }

  const { data: batch } = await supabase.from("migration_batches").select("header, source_file_name, purged_at").eq("id", id).maybeSingle();
  if (!batch) return new NextResponse("Not found", { status: 404 });
  if (batch.purged_at) return new NextResponse("The uploaded values have been deleted after the retention period.", { status: 410 });

  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("migration_rows")
      .select("row_number, status, raw, errors, duplicate_reason, note")
      .eq("batch_id", id)
      .in("status", ["invalid", "duplicate", "skipped", "failed", "kept"])
      .order("row_number")
      .range(from, from + 999);
    if (error) return new NextResponse("Couldn't read the rows.", { status: 500 });
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) break;
  }
  const header = batch.header as string[];
  const csv = toCsv([
    ["Row", "Status", "Problem", ...header],
    ...rows.map((r) => [
      String(r.row_number),
      ROW_STATUS_LABELS[r.status],
      [...r.errors.map((e) => `${e.field}: ${e.message}`), r.duplicate_reason, r.note].filter(Boolean).join("; "),
      ...header.map((_, i) => r.raw?.[i] ?? ""),
    ]),
  ]);
  const base = String(batch.source_file_name).replace(/\.[^.]+$/, "").replace(/[^\w .-]+/g, "_").slice(0, 80) || "import";
  return new NextResponse(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${base} - not imported.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
