"use client";
import { createBrowserClient } from "@supabase/ssr";
import { SUPABASE_PUBLISHABLE_KEY, SUPABASE_URL } from "@/lib/env";
import { sessionCookieOptions } from "./cookie-options";

/** Browser client (realtime, client-side reads). RLS applies as the signed-in user. */
export function createClient() {
  return createBrowserClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, { cookieOptions: sessionCookieOptions });
}
