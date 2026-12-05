import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/env";
import { sessionCookieOptions } from "./cookie-options";

/** Paths reachable without signing in. */
const PUBLIC_PATHS = ["/login", "/signup", "/forgot-password", "/auth", "/invite"];

export function isPublicPath(pathname: string) {
  return pathname === "/" || PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * What the proxy does with a request. It only ever sends signed-out visitors
 * to sign in; it never redirects AWAY from a page because someone looks signed
 * in (a locally valid token may belong to a revoked session).
 */
export function proxyRedirect(signedIn: boolean, pathname: string): "login" | null {
  return !signedIn && !isPublicPath(pathname) ? "login" : null;
}

/**
 * Refreshes the Supabase session cookie on every request and redirects
 * signed-out visitors away from protected pages. This is a convenience
 * layer only — authorisation is enforced by RLS in the database.
 */
export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({ request });
  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) return response;

  const supabase = createServerClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    cookieOptions: sessionCookieOptions,
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet, headers) => {
        toSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        toSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        Object.entries(headers ?? {}).forEach(([k, v]) => response.headers.set(k, v));
      },
    },
  });

  // getClaims() verifies the JWT signature locally. It cannot tell whether the
  // session was since revoked (signed out on another device), so the proxy
  // only uses it to send signed-OUT visitors to /login. Deciding that someone
  // IS signed in (e.g. to skip the sign-in page) is left to the pages, which
  // ask the Auth server. Doing both here caused a /login <-> /dashboard loop.
  const { data } = await supabase.auth.getClaims();
  const signedIn = Boolean(data?.claims?.sub);
  const { pathname, search } = request.nextUrl;

  if (proxyRedirect(signedIn, pathname) === "login") {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = `?next=${encodeURIComponent(pathname + search)}`;
    return NextResponse.redirect(url);
  }
  return response;
}
