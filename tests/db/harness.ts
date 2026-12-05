import { PGlite } from "@electric-sql/pglite";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..", "..");

/** Fresh database with the Supabase shim and every migration applied, in order. */
export async function createTestDb() {
  const db = new PGlite();
  await db.exec(readFileSync(join(__dirname, "supabase-shim.sql"), "utf8"));
  const dir = join(root, "supabase", "migrations");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    try {
      await db.exec(readFileSync(join(dir, file), "utf8"));
    } catch (e) {
      throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
    }
  }
  return db;
}

export type Db = Awaited<ReturnType<typeof createTestDb>>;

/** Create an auth user (as the platform would) and return its id. */
export async function createUser(db: Db, email: string, fullName = email.split("@")[0]) {
  const id = crypto.randomUUID();
  await db.query("insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)", [
    id,
    email,
    JSON.stringify({ full_name: fullName }),
  ]);
  return id;
}

/**
 * Run fn as a signed-in user: role `authenticated` with the JWT sub claim
 * set, exactly how Supabase evaluates RLS for API requests.
 */
export async function asUser<T>(db: Db, userId: string, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    await tx.exec("set local role authenticated");
    return fn(tx as unknown as Db);
  });
}

/**
 * Run as a signed-in user whose session passed MFA (JWT `aal` = aal2), the
 * way Supabase sets `request.jwt.claims` for a verified TOTP session.
 */
export async function asUserMfa<T>(db: Db, userId: string, fn: (tx: Db) => Promise<T>, aal = "aal2"): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: userId, role: "authenticated", aal })]);
    await tx.exec("set local role authenticated");
    return fn(tx as unknown as Db);
  });
}

/** Run as the anonymous (signed-out) role. */
export async function asAnon<T>(db: Db, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.exec("set local role anon");
    return fn(tx as unknown as Db);
  });
}

export const orgPayload = (name: string, abn: string) => ({
  legal_name: name,
  abn,
  business_email: `admin@${name.toLowerCase().replace(/\W/g, "")}.com.au`,
  phone: "0398765432",
  address_line1: "1 Example St",
  suburb: "Dandenong",
  state: "VIC",
  postcode: "3175",
  timezone: "Australia/Melbourne",
});
