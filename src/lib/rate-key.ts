import { createHmac, randomBytes } from "node:crypto";

/** Shortest RATE_LIMIT_SECRET accepted (32 bytes of hex or base64 is longer). */
export const MIN_SECRET_LENGTH = 32;

let ephemeral: Buffer | null = null;
let warned = false;

/** Whether a usable RATE_LIMIT_SECRET is configured (for status reporting). */
export function rateLimitSecretConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return (env.RATE_LIMIT_SECRET ?? "").length >= MIN_SECRET_LENGTH;
}

/**
 * Key for a rate-limit bucket: always an HMAC-SHA256, so nobody outside the
 * server can work out the key for someone else's address or email and fill
 * their bucket through the public `check_rate_limit` function.
 *
 * Without a configured secret, a random per-instance key is used instead of
 * a predictable hash. Limits then count per server instance (weaker, never
 * guessable) and a warning is logged once so the gap is visible.
 */
export function rateKey(...parts: string[]): string {
  const data = parts.map((p) => p.trim().toLowerCase()).join("|");
  let key: string | Buffer;
  if (rateLimitSecretConfigured()) {
    key = process.env.RATE_LIMIT_SECRET as string;
  } else {
    if (!warned) {
      warned = true;
      console.error(JSON.stringify({ event: "rate_limit_secret_missing", min_length: MIN_SECRET_LENGTH }));
    }
    ephemeral ??= randomBytes(32);
    key = ephemeral;
  }
  return createHmac("sha256", key).update(data).digest("hex");
}
