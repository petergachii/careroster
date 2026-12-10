/** Shape of `public.my_security_status()`. */
export type SecurityStatus = {
  has_passkey: boolean;
  passkeys: number;
  has_totp: boolean;
  session_aal: string;
  session_passkey_at: string | null;
  deadline: string | null;
  privileged_deadline: string | null;
  required_now: boolean;
  step_up_minutes: number;
  step_up_required: boolean;
};

type Aal = { currentLevel: string | null; nextLevel: string | null } | null;

/**
 * Routing decision before the app loads data:
 * - an account with a second factor must use it at sign-in (/verify);
 * - after the deadline, a session without a passkey goes to verify (if the
 *   person has one) or to set one up.
 */
export function routeForAssurance(aal: Aal, status: SecurityStatus | null): string | null {
  if (aal && aal.nextLevel === "aal2" && aal.currentLevel !== "aal2") return "/verify";
  if (status?.required_now) return status.has_passkey ? "/verify" : "/account/security";
  return null;
}

/** Database errors raised by the passkey checks (PostgREST error codes). */
export function isPasskeyError(error: { code?: string } | null | undefined): "PASSKEY_REQUIRED" | "STEP_UP_REQUIRED" | null {
  if (error?.code === "PASSKEY_REQUIRED" || error?.code === "STEP_UP_REQUIRED") return error.code;
  return null;
}
