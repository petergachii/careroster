import { createHash, createHmac } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";

const SECRET = "x".repeat(48);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

async function load() {
  return import("./rate-key");
}

describe("rate-limit keys (audit F-02)", () => {
  it("are an HMAC with the configured secret", async () => {
    vi.stubEnv("RATE_LIMIT_SECRET", SECRET);
    const { rateKey } = await load();
    expect(rateKey("sign_in", "ip", "203.0.113.5", "")).toBe(
      createHmac("sha256", SECRET).update("sign_in|ip|203.0.113.5|").digest("hex"),
    );
  });

  it("are never the predictable plain hash an outsider could compute", async () => {
    vi.stubEnv("RATE_LIMIT_SECRET", "");
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const { rateKey } = await load();
    const plain = createHash("sha256").update("sign_in|ip|203.0.113.5|").digest("hex");
    const key = rateKey("sign_in", "ip", "203.0.113.5", "");
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(key).not.toBe(plain);
    // Stable within an instance, so counting still works.
    expect(rateKey("sign_in", "ip", "203.0.113.5", "")).toBe(key);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(String(spy.mock.calls[0][0])).not.toContain(SECRET);
  });

  it("treats a short secret as missing", async () => {
    vi.stubEnv("RATE_LIMIT_SECRET", "short");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { rateKey, rateLimitSecretConfigured } = await load();
    expect(rateLimitSecretConfigured()).toBe(false);
    expect(rateKey("a")).not.toBe(createHmac("sha256", "short").update("a").digest("hex"));
  });

  it("keys differ by action, rule, address and email", async () => {
    vi.stubEnv("RATE_LIMIT_SECRET", SECRET);
    const { rateKey } = await load();
    const keys = new Set([
      rateKey("sign_in", "ip", "1.1.1.1", ""),
      rateKey("password_reset", "ip", "1.1.1.1", ""),
      rateKey("sign_in", "ip_email", "1.1.1.1", "a@x.au"),
      rateKey("sign_in", "ip_email", "1.1.1.1", "b@x.au"),
      rateKey("sign_in", "ip", "1.1.1.2", ""),
    ]);
    expect(keys.size).toBe(5);
  });
});
