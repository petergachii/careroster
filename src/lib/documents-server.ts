import "server-only";
import type { createClient } from "@/lib/supabase/server";

const BUCKET = "employee-documents";

/** Read the first bytes of a stored file (as the signed-in user, so RLS applies). */
export async function firstBytes(supabase: Awaited<ReturnType<typeof createClient>>, path: string): Promise<Uint8Array | null> {
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60);
  if (!data?.signedUrl) return null;
  try {
    const res = await fetch(data.signedUrl, { headers: { Range: "bytes=0-15" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!res.ok || !res.body) return null;
    const reader = res.body.getReader();
    const { value } = await reader.read();
    await reader.cancel();
    return value ?? null;
  } catch {
    return null;
  }
}

