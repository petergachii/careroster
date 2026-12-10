/**
 * Security headers sent with every page (see next.config.ts).
 *
 * The app uses Partial Prerendering, which can't carry per-request nonces, so
 * the policy follows the "without nonces" form in the Next.js CSP guide:
 * inline scripts stay allowed, but everything that limits damage from an
 * injected script is locked down: no framing (clickjacking), no plugins, no
 * <base> hijacking, forms only post back to this site, and the page can only
 * talk to this site and our own Supabase project.
 */
export function contentSecurityPolicy(supabaseUrl: string, dev = false) {
  let supabase = "";
  try {
    supabase = supabaseUrl ? new URL(supabaseUrl).origin : "";
  } catch {
    supabase = "";
  }
  const realtime = supabase.replace(/^http/, "ws");
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", supabase].filter(Boolean),
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", supabase, realtime].filter(Boolean),
    "frame-src": ["'none'"],
    "frame-ancestors": ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "worker-src": ["'self'", "blob:"],
    "manifest-src": ["'self'"],
  };
  const policy = Object.entries(directives).map(([k, v]) => `${k} ${v.join(" ")}`);
  // Production runs entirely on HTTPS; local test servers on plain HTTP must not be rewritten.
  if (!dev && (!supabase || supabase.startsWith("https://"))) policy.push("upgrade-insecure-requests");
  return policy.join("; ");
}

export function securityHeaders(supabaseUrl: string, dev = false) {
  return [
    { key: "Content-Security-Policy", value: contentSecurityPolicy(supabaseUrl, dev) },
    { key: "X-Frame-Options", value: "DENY" },
    { key: "X-Content-Type-Options", value: "nosniff" },
    { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
    // Location is used only for the optional clock-in check, on this site.
    { key: "Permissions-Policy", value: "camera=(), microphone=(), payment=(), usb=(), geolocation=(self), publickey-credentials-get=(self), publickey-credentials-create=(self), interest-cohort=()" },
    { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
    { key: "X-DNS-Prefetch-Control", value: "off" },
  ];
}
