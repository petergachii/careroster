/**
 * Attempt limits for signed-out actions. "ip" counts every attempt from one
 * address; "ip_email" counts attempts for one account from one address, so
 * one person mistyping can't lock out an office sharing an IP.
 */
export type RateAction = "sign_in" | "sign_up" | "password_reset";
export type RateRule = { by: "ip" | "ip_email"; limit: number; windowSeconds: number };

export const RATE_RULES: Record<RateAction, RateRule[]> = {
  sign_in: [
    { by: "ip_email", limit: 8, windowSeconds: 15 * 60 },
    { by: "ip", limit: 40, windowSeconds: 15 * 60 },
  ],
  sign_up: [{ by: "ip", limit: 6, windowSeconds: 60 * 60 }],
  password_reset: [
    { by: "ip_email", limit: 3, windowSeconds: 60 * 60 },
    { by: "ip", limit: 10, windowSeconds: 60 * 60 },
  ],
};
