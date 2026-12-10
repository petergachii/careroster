import "server-only";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { RATE_RULES, type RateAction } from "@/lib/rate-rules";
import { rateKey } from "@/lib/rate-key";

export { rateKey };

/** The visitor's IP as Vercel reports it (Vercel overwrites these headers, so they can't be spoofed there). */
export async function clientIp(): Promise<string> {
  const h = await headers();
  return (h.get("x-real-ip") || h.get("x-forwarded-for")?.split(",")[0] || "unknown").trim().toLowerCase();
}

/**
 * Count an attempt against every rule for the action. Returns the seconds to
 * wait (0 = go ahead). If the check itself fails, the attempt is allowed:
 * a database problem must not lock everyone out, and Supabase's own limits
 * still apply.
 */
export async function checkRateLimit(action: RateAction, email?: string): Promise<number> {
  const ip = await clientIp();
  const supabase = await createClient();
  const results = await Promise.all(
    RATE_RULES[action].map(async (rule) => {
      const key = rateKey(action, rule.by, ip, rule.by === "ip_email" ? (email ?? "") : "");
      const { data, error } = await supabase.rpc("check_rate_limit", {
        p_key: key,
        p_limit: rule.limit,
        p_window_seconds: rule.windowSeconds,
        p_kind: action,
      });
      if (error) {
        console.warn(JSON.stringify({ event: "rate_limit_check_failed", action }));
        return 0;
      }
      return Number(data) || 0;
    }),
  );
  const wait = Math.max(0, ...results);
  if (wait > 0) console.warn(JSON.stringify({ event: "rate_limited", action, wait }));
  return wait;
}

export function waitMessage(seconds: number) {
  const minutes = Math.ceil(seconds / 60);
  return `Too many attempts. Please wait ${minutes} minute${minutes === 1 ? "" : "s"} and try again.`;
}
