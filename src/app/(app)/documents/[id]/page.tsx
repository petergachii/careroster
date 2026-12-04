import { notFound, redirect } from "next/navigation";
import { requireOrgSession } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";

/** Notification links land here and go to the right documents page. */
export default async function DocumentPage({ params }: PageProps<"/documents/[id]">) {
  const { id } = await params;
  const session = await requireOrgSession();
  const supabase = await createClient();
  const { data: doc } = await supabase.from("employee_documents").select("employee_id").eq("id", id).maybeSingle();
  if (!doc) notFound();
  const { data: mine } = await supabase.from("employees").select("id").eq("id", doc.employee_id).eq("user_id", session.userId).maybeSingle();
  redirect(mine ? `/profile/documents#doc-${id}` : `/employees/${doc.employee_id}/documents#doc-${id}`);
}
