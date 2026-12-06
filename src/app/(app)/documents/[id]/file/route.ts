import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * Download a document. The row is read as the signed-in user, so RLS decides
 * who may have it; the download is recorded, then the file is served through
 * a signed link that expires after a minute. Documents never have public URLs.
 */
export async function GET(_req: NextRequest, ctx: RouteContext<"/documents/[id]/file">) {
  const { id } = await ctx.params;
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) return new NextResponse("Sign in to download this document.", { status: 401 });
  if (!/^[0-9a-f-]{36}$/.test(id)) return new NextResponse("Not found", { status: 404 });

  const { data: doc } = await supabase.from("employee_documents").select("id, storage_path, file_name").eq("id", id).maybeSingle();
  if (!doc) return new NextResponse("Not found", { status: 404 });
  const { error } = await supabase.rpc("log_document_access", { p_document: doc.id, p_action: "downloaded" });
  if (error) return new NextResponse("The document couldn't be downloaded. Try again.", { status: 503 });
  const { data } = await supabase.storage.from("employee-documents").createSignedUrl(doc.storage_path, 60, { download: doc.file_name });
  if (!data?.signedUrl) return new NextResponse("Not found", { status: 404 });
  return NextResponse.redirect(data.signedUrl, { status: 303, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}
