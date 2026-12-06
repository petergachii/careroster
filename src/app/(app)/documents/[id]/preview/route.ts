import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { PreviewInfo } from "@/lib/document-preview/load";

/** How long a preview link works. The viewer reads the file straight away. */
const LINK_SECONDS = 300;

/**
 * Preview link for one employee document (1.2.4). The row is read as the
 * signed-in user, so RLS decides access exactly as for downloads; anyone who
 * can't see it gets 404. The view is recorded, then a short-lived signed link
 * (inline, not a download) is returned for the browser to read the file from
 * private storage. `?refresh=1` renews an expired link without recording
 * another view.
 */
export async function GET(req: NextRequest, ctx: RouteContext<"/documents/[id]/preview">) {
  const { id } = await ctx.params;
  const noStore = { "Cache-Control": "no-store" };
  if (!/^[0-9a-f-]{36}$/.test(id)) return NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return NextResponse.json({ error: "Sign in to view this document." }, { status: 401, headers: noStore });

  const { data: doc } = await supabase
    .from("employee_documents")
    .select("id, storage_path, file_name, mime_type, size_bytes")
    .eq("id", id)
    .maybeSingle();
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });

  if (req.nextUrl.searchParams.get("refresh") !== "1") {
    const { error } = await supabase.rpc("log_document_access", { p_document: doc.id, p_action: "viewed" });
    // Access was just confirmed by RLS; if recording fails, don't show the file unrecorded.
    if (error) return NextResponse.json({ error: "The document couldn't be opened. Try again." }, { status: 503, headers: noStore });
  }
  const { data } = await supabase.storage.from("employee-documents").createSignedUrl(doc.storage_path, LINK_SECONDS);
  if (!data?.signedUrl) return NextResponse.json({ error: "Not found" }, { status: 404, headers: noStore });

  const body: PreviewInfo = {
    url: data.signedUrl,
    expiresAt: new Date(Date.now() + LINK_SECONDS * 1000).toISOString(),
    fileName: doc.file_name,
    mimeType: doc.mime_type,
    sizeBytes: doc.size_bytes,
  };
  return NextResponse.json(body, { headers: { ...noStore, "Referrer-Policy": "no-referrer" } });
}
