"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/site-url";
import { checkRateLimit, waitMessage } from "@/lib/rate-limit";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  safeNextPath,
  signInSchema,
  signUpSchema,
} from "@/lib/validation/auth";

export type FormState = {
  error?: string;
  message?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  values?: Record<string, string>;
};

const fieldErrors = (e: z.ZodError) => z.flattenError(e).fieldErrors as Record<string, string[] | undefined>;

export async function signIn(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = signInSchema.safeParse(Object.fromEntries(formData));
  const email = String(formData.get("email") ?? "");
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values: { email } };

  const wait = await checkRateLimit("sign_in", parsed.data.email);
  if (wait > 0) return { error: waitMessage(wait), values: { email } };

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    // Same message for unknown email and wrong password: no account enumeration.
    const unconfirmed = error.code === "email_not_confirmed";
    return {
      error: unconfirmed ? "Please confirm your email address first — check your inbox." : "Email or password is incorrect.",
      values: { email },
    };
  }
  const next = safeNextPath(formData.get("next"));
  // Password accepted: anyone with a passkey (or authenticator app) confirms
  // with it next, keeping where they were going.
  const { data: aal } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (aal?.nextLevel === "aal2" && aal.currentLevel !== "aal2") redirect(`/verify?next=${encodeURIComponent(next)}`);
  redirect(next);
}

export async function signUp(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = signUpSchema.safeParse(Object.fromEntries(formData));
  const values = { email: String(formData.get("email") ?? ""), full_name: String(formData.get("full_name") ?? "") };
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error), values };

  const wait = await checkRateLimit("sign_up");
  if (wait > 0) return { error: waitMessage(wait), values };

  // After confirming their email, new users continue to onboarding, or back to an invitation.
  const next = safeNextPath(formData.get("next"), "/onboarding");
  const supabase = await createClient();
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { full_name: parsed.data.full_name },
      emailRedirectTo: `${await siteUrl()}/auth/confirm?next=${encodeURIComponent(next)}`,
    },
  });
  if (error) {
    if (error.code === "weak_password") return { fieldErrors: { password: [error.message] }, values };
    return { error: "We couldn't create your account. Please try again.", values };
  }
  if (data.session) redirect(next); // email confirmation disabled in this project
  if (next.startsWith("/invite/")) {
    return {
      message: `We've sent a confirmation link to ${parsed.data.email}. Open it, then sign in with your new password: you'll go straight to your invitation.`,
    };
  }
  return { message: `We've sent a confirmation link to ${parsed.data.email}. Open it to finish setting up.` };
}

export async function requestPasswordReset(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = forgotPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const wait = await checkRateLimit("password_reset", parsed.data.email);
  if (wait > 0) return { error: waitMessage(wait) };

  const supabase = await createClient();
  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${await siteUrl()}/auth/confirm?next=/reset-password`,
  });
  // Always the same response, whether or not the account exists.
  return { message: "If an account exists for that email, we've sent a link to reset your password." };
}

export async function resetPassword(_: FormState, formData: FormData): Promise<FormState> {
  const parsed = resetPasswordSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { fieldErrors: fieldErrors(parsed.error) };

  const supabase = await createClient();
  const { error } = await supabase.auth.updateUser({ password: parsed.data.password });
  if (error) {
    return {
      error:
        error.code === "same_password"
          ? "Choose a password you haven't used before."
          : "Your reset link has expired. Request a new one.",
    };
  }
  // A new password must end every other session (a stolen session would
  // otherwise survive the reset). This session stays signed in.
  const revoked = await supabase.auth.signOut({ scope: "others" });
  await supabase.rpc("record_account_security_event", { p_kind: "password_changed" });
  if (revoked.error) {
    console.error(JSON.stringify({ event: "password_change_signout_others_failed" }));
    return {
      error:
        "Your password was changed, but we couldn't sign out your other devices. Sign out, sign in again and change your password once more.",
    };
  }
  redirect("/dashboard");
}

export async function signOut() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  redirect("/login");
}
