/**
 * Session cookie settings, shared by the server, proxy and browser clients.
 *
 * `Secure` keeps the session off plain HTTP in production (browsers treat
 * http://localhost as secure, so local test runs still work).
 *
 * The cookie is deliberately NOT HttpOnly: the browser client needs the access
 * token for live notifications and direct-to-storage uploads. That is the
 * @supabase/ssr design; the risk is reduced by the Content-Security-Policy,
 * React's output escaping and short-lived access tokens (see SECURITY-PROMPT.md).
 */
export const sessionCookieOptions = {
  path: "/",
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
};
