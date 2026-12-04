import { Suspense } from "react";
import { redirect } from "next/navigation";

/**
 * Signed-out visitors are sent on to /login by the proxy.
 * If Supabase falls back to the site root after an email link (because the
 * redirect address wasn't allow-listed), finish the sign-in at /auth/confirm
 * instead of dropping the one-time code.
 */
export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={null}>
      <Forward searchParams={searchParams} />
    </Suspense>
  );
}

async function Forward({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const sp = await searchParams;
  const pass = new URLSearchParams();
  for (const key of ["code", "token_hash", "type", "next"] as const) {
    const v = sp[key];
    if (typeof v === "string") pass.set(key, v);
  }
  if (pass.has("code") || pass.has("token_hash")) redirect(`/auth/confirm?${pass.toString()}`);
  redirect("/dashboard");
  return null;
}
