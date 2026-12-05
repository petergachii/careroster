import { beforeAll, describe, expect, it } from "vitest";
import { asAnon, asUser, createTestDb, createUser, type Db } from "./harness";

const key = (c: string) => c.repeat(64);
const hit = (tx: Db, k: string, limit: number, win = 900) =>
  tx.query<{ w: number }>("select public.check_rate_limit($1, $2, $3, 'sign_in') as w", [k, limit, win]).then((r) => r.rows[0].w);

let db: Db;
let user: string;
beforeAll(async () => {
  db = await createTestDb();
  user = await createUser(db, "rl@example.test");
}, 120_000);

describe("rate limits", () => {
  it("allows up to the limit, then blocks with a wait time, signed-out", async () => {
    const results = await asAnon(db, async (tx) => {
      const out: number[] = [];
      for (let i = 0; i < 5; i++) out.push(await hit(tx, key("a"), 3));
      return out;
    });
    expect(results.slice(0, 3)).toEqual([0, 0, 0]);
    expect(results[3]).toBeGreaterThan(0);
    expect(results[3]).toBeLessThanOrEqual(900);
    expect(results[4]).toBeGreaterThan(0);
  });

  it("keeps keys separate", async () => {
    expect(await asAnon(db, (tx) => hit(tx, key("b"), 3))).toBe(0);
  });

  it("logs one security event per tripped window, without the full key", async () => {
    const r = await db.query<{ kind: string; key_prefix: string }>("select kind, key_prefix from private.security_events");
    expect(r.rows).toEqual([{ kind: "sign_in_rate_limited", key_prefix: "a".repeat(12) }]);
  });

  it("starts a fresh window once the old one has passed", async () => {
    await db.query("update private.rate_limits set window_start = now() - interval '20 minutes' where key = $1", [key("a")]);
    expect(await asAnon(db, (tx) => hit(tx, key("a"), 3))).toBe(0);
  });

  it("rejects malformed keys and silly limits", async () => {
    await expect(asAnon(db, (tx) => hit(tx, "not-a-hash", 3))).rejects.toThrow(/Invalid key/);
    await expect(asAnon(db, (tx) => hit(tx, key("c"), 0))).rejects.toThrow(/Invalid limit/);
    await expect(asAnon(db, (tx) => hit(tx, key("c"), 3, 999999))).rejects.toThrow(/Invalid window/);
  });

  it("counters and the security log can't be read or changed through the API", async () => {
    for (const run of [(f: (tx: Db) => Promise<unknown>) => asAnon(db, f), (f: (tx: Db) => Promise<unknown>) => asUser(db, user, f)]) {
      await expect(run((tx) => tx.query("select * from private.rate_limits"))).rejects.toThrow(/permission denied/);
      await expect(run((tx) => tx.query("delete from private.rate_limits"))).rejects.toThrow(/permission denied/);
      await expect(run((tx) => tx.query("select * from private.security_events"))).rejects.toThrow(/permission denied/);
    }
  });
});
