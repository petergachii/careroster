"use server";

import { requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/lib/actions";

/** Ends every other session for this account (other browsers and devices). */
export async function signOutOtherDevices(): Promise<ActionResult> {
  await requireUser();
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut({ scope: "others" });
  if (error) return { error: "Couldn't sign out your other devices. Try again." };
  await supabase.rpc("record_account_security_event", { p_kind: "other_sessions_ended" });
  return { ok: true, message: "Your other devices have been signed out." };
}
