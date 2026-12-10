"use client";

/**
 * Passkeys as the second factor (Supabase Auth WebAuthn MFA). The browser and
 * the device do the cryptography: CareRoster never sees a fingerprint, face or
 * PIN — only the public key the device creates and a signed challenge. Supabase
 * Auth checks the signature and only then raises the session to AAL2 with an
 * "mfa/webauthn" claim, which is what the database trusts. Nothing here sets a
 * flag the server relies on.
 */

async function client() {
  const { createClient } = await import("@/lib/supabase/client");
  return createClient();
}

type Supa = Awaited<ReturnType<typeof client>>;
type AuthOverrides = NonNullable<Parameters<Supa["auth"]["mfa"]["webauthn"]["authenticate"]>[1]>;
type RegisterOverrides = NonNullable<Parameters<Supa["auth"]["mfa"]["webauthn"]["register"]>[1]>;

// Ask the device to confirm it's the owner (fingerprint, face, PIN or security-key
// PIN). Supabase's server accepts "preferred"; asking for "required" here means
// devices that can verify the user always do.
const AUTH_OVERRIDES = { userVerification: "required" } as unknown as AuthOverrides;
const REGISTER_OVERRIDES = {
  authenticatorSelection: { userVerification: "required", residentKey: "preferred" },
} as unknown as RegisterOverrides;

export type PasskeyFactor = { id: string; friendly_name?: string | null; status: string; created_at: string; factor_type: string };

export function passkeysSupported() {
  return typeof window !== "undefined" && typeof window.PublicKeyCredential === "function";
}

/** Plain-language message for a failed passkey ceremony. */
export function passkeyErrorMessage(error: unknown): string {
  const e = error as { name?: string; code?: string; message?: string } | null;
  const code = e?.code ?? "";
  const name = e?.name ?? "";
  const text = `${name} ${code} ${e?.message ?? ""}`;
  if (/mfa_webauthn_(enroll|verify)_not_enabled/.test(text))
    return "Passkeys aren't switched on for CareRoster yet. Ask your CareRoster administrator.";
  if (/NotAllowedError|ERROR_CEREMONY_ABORTED|cancel/i.test(text))
    return "The passkey request was cancelled or timed out. Try again when you're ready.";
  if (/InvalidStateError|ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED/.test(text))
    return "This device already has a CareRoster passkey. Use it, or add a passkey on another device.";
  if (/SecurityError|rpId|origin/i.test(text)) return "Passkeys can't be used on this address. Open CareRoster from its usual address and try again.";
  if (/insufficient_aal/.test(text)) return "Confirm it's you first (use your existing passkey or authenticator app), then try again.";
  if (/too_many_enrolled_mfa_factors/.test(text)) return "You have the most passkeys allowed. Remove one you no longer use first.";
  if (/mfa_verification_failed|mfa_verification_rejected|webauthn_challenge_expired|mfa_challenge_expired/.test(text))
    return "That passkey couldn't be verified. Try again.";
  return "Something went wrong with the passkey. Try again.";
}

export async function listFactors() {
  const supabase = await client();
  const { data, error } = await supabase.auth.mfa.listFactors();
  if (error || !data) throw error ?? new Error("listFactors");
  const all = data.all as unknown as PasskeyFactor[];
  return {
    passkeys: all.filter((f) => f.factor_type === "webauthn" && f.status === "verified"),
    unverifiedPasskeys: all.filter((f) => f.factor_type === "webauthn" && f.status !== "verified"),
    totp: all.filter((f) => f.factor_type === "totp" && f.status === "verified"),
  };
}

/** Sign in with an existing passkey (raises this session to AAL2 / mfa/webauthn). */
export async function verifyWithPasskey(factorId?: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const supabase = await client();
    let id = factorId;
    if (!id) {
      const f = await listFactors();
      id = f.passkeys[0]?.id;
      if (!id) return { ok: false, message: "You don't have a passkey yet. Set one up first." };
    }
    const { error } = await supabase.auth.mfa.webauthn.authenticate({ factorId: id }, AUTH_OVERRIDES);
    if (error) return { ok: false, message: passkeyErrorMessage(error) };
    return { ok: true };
  } catch (e) {
    return { ok: false, message: passkeyErrorMessage(e) };
  }
}

/** Create a new passkey on this device and verify it straight away. */
export async function addPasskey(friendlyName: string): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const supabase = await client();
    // Clear half-finished set-ups (a cancelled prompt leaves an unverified factor).
    const f = await listFactors();
    for (const u of f.unverifiedPasskeys) await supabase.auth.mfa.unenroll({ factorId: u.id });
    const { error } = await supabase.auth.mfa.webauthn.register({ friendlyName }, REGISTER_OVERRIDES);
    if (error) return { ok: false, message: passkeyErrorMessage(error) };
    return { ok: true };
  } catch (e) {
    return { ok: false, message: passkeyErrorMessage(e) };
  }
}

export async function removeFactor(factorId: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const supabase = await client();
  const { error } = await supabase.auth.mfa.unenroll({ factorId });
  if (error) return { ok: false, message: passkeyErrorMessage(error) };
  return { ok: true };
}

/** A device-friendly default name, e.g. "Windows device" or "iPhone". */
export function defaultPasskeyName() {
  if (typeof navigator === "undefined") return "Passkey";
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android device";
  if (/Mac OS X/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "Windows device";
  return "Passkey";
}
