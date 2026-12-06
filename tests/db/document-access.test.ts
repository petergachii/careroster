/**
 * Document preview access (1.2.4): private.can_view_document must give the
 * same answer as the employee_documents read policy for every user and
 * document, and access logging must only accept documents the caller can see.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { asUser, createTestDb, createUser, orgPayload, type Db } from "./harness";

let db: Db;
const users: Record<string, string> = {};
const docs: Record<string, string> = {};
let org: string, other: string;
const one = async <T>(tx: Db, sql: string, p: unknown[] = []) => (await tx.query<T>(sql, p)).rows[0];

beforeAll(async () => {
  db = await createTestDb();
  for (const n of ["admin", "coord", "hm", "worker", "worker2", "otherAdmin", "outsider"]) users[n] = await createUser(db, `${n}@t.test`);
  org = await asUser(db, users.admin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Doc Care", "12312312312")])).id);
  other = await asUser(db, users.otherAdmin, async (tx) => (await one<{ id: string }>(tx, "select public.create_organisation($1) as id", [orgPayload("Other Docs", "32132132132")])).id);
  const role = async (key: string) => (await one<{ id: string }>(db, "select id from public.roles where organisation_id = $1 and system_key = $2", [org, key])).id;
  const member = async (u: string, r: string, key: string) =>
    (await one<{ id: string }>(db, "insert into public.organisation_memberships (organisation_id, user_id, role, role_id) values ($1,$2,$3,$4) returning id", [org, u, r, await role(key)])).id;
  await member(users.coord, "coordinator", "coordinator");
  await member(users.worker, "support_worker", "support_worker");
  await member(users.worker2, "support_worker", "support_worker");
  const mHm = await member(users.hm, "coordinator", "coordinator");
  const loc = async (n: string) => (await one<{ id: string }>(db, "insert into public.service_locations (organisation_id, name, kind) values ($1,$2,'sil_home') returning id", [org, n])).id;
  const houseA = await loc("House A");
  const houseB = await loc("House B");
  const emp = async (o: string, first: string, user: string | null, l: string | null) => {
    const id = (await one<{ id: string }>(db, "insert into public.employees (organisation_id, first_name, last_name, user_id) values ($1,$2,'E',$3) returning id", [o, first, user])).id;
    if (l) await db.query("insert into public.employee_locations (organisation_id, employee_id, location_id) values ($1,$2,$3)", [o, id, l]);
    return id;
  };
  const empW = await emp(org, "Wren", users.worker, houseA);
  const empW2 = await emp(org, "Wade", users.worker2, houseB);
  const empOther = await emp(other, "Olive", null, null);
  await asUser(db, users.admin, (tx) => tx.query("select public.set_member_scope($1,false,$2)", [mHm, [houseA]]));
  const cat = async (o: string, name: string) => (await one<{ id: string }>(db, "select id from public.document_categories where organisation_id = $1 and name = $2", [o, name])).id;
  const cPolice = await cat(org, "National police check");
  const cOther = await cat(org, "Other");
  await db.query("update public.document_categories set restricted = true where id = $1", [cPolice]);
  // Hidden from employees themselves.
  await db.query("update public.document_categories set employee_can_view = false, employee_can_upload = false where id = $1", [cOther]);

  const doc = async (key: string, o: string, e: string, c: string, status: string, by: string) => {
    docs[key] = (await one<{ id: string }>(db,
      `insert into public.employee_documents (organisation_id, employee_id, category_id, storage_path, file_name, mime_type, size_bytes, status, version, uploaded_by)
       values ($1,$2,$3,$4,'f.pdf','application/pdf',100,$5,1,$6) returning id`,
      [o, e, c, `${o}/${e}/${crypto.randomUUID()}.pdf`, status, by])).id;
  };
  const cQual = await cat(org, "Qualification");
  await doc("wQual", org, empW, cQual, "approved", users.worker);
  await doc("wPolice", org, empW, cPolice, "approved", users.admin);
  await doc("wHidden", org, empW, cOther, "approved", users.admin);
  await doc("wDraftOwn", org, empW, cQual, "draft", users.worker);
  await doc("wDraftAdmin", org, empW, cQual, "draft", users.admin);
  await doc("w2Qual", org, empW2, cQual, "submitted", users.worker2);
  await doc("w2Imported", org, empW2, cQual, "imported", users.admin);
  await doc("other", other, empOther, await cat(other, "Qualification"), "approved", users.otherAdmin);
}, 120_000);

describe("can_view_document", () => {
  it("matches the read policy for every user and document", async () => {
    const mismatches: string[] = [];
    for (const [u, uid] of Object.entries(users)) {
      for (const [d, did] of Object.entries(docs)) {
        const [rls, fn] = await asUser(db, uid, async (tx) => [
          (await tx.query("select 1 from public.employee_documents where id = $1", [did])).rows.length === 1,
          (await one<{ v: boolean }>(tx, "select private.can_view_document($1) v", [did])).v,
        ]);
        if (rls !== fn) mismatches.push(`${u}/${d}: policy ${rls}, function ${fn}`);
      }
    }
    expect(mismatches).toEqual([]);
  });

  it("covers the cases that matter (spot checks)", async () => {
    const sees = (u: string, d: string) => asUser(db, users[u], async (tx) => (await one<{ v: boolean }>(tx, "select private.can_view_document($1) v", [docs[d]])).v);
    expect(await sees("worker", "wQual")).toBe(true);
    expect(await sees("worker", "wHidden")).toBe(false);
    expect(await sees("worker", "w2Qual")).toBe(false);
    expect(await sees("worker", "wDraftAdmin")).toBe(false);
    expect(await sees("worker", "wDraftOwn")).toBe(true);
    expect(await sees("hm", "w2Qual")).toBe(false);
    expect(await sees("otherAdmin", "wQual")).toBe(false);
    expect(await sees("outsider", "wQual")).toBe(false);
    expect(await sees("admin", "wPolice")).toBe(true);
  });
});

describe("log_document_access", () => {
  const log = (u: string, d: string, a = "viewed") => asUser(db, users[u], (tx) => tx.query("select public.log_document_access($1,$2)", [docs[d], a]));

  it("records views and downloads of documents the caller can see, once a minute", async () => {
    await log("worker", "wQual");
    await log("worker", "wQual");
    await log("worker", "wQual", "downloaded");
    await log("admin", "wQual");
    const rows = (await db.query<{ action: string; actor_user_id: string }>("select action, actor_user_id from public.document_access_events where document_id = $1 order by id", [docs.wQual])).rows;
    expect(rows).toEqual([
      { action: "viewed", actor_user_id: users.worker },
      { action: "downloaded", actor_user_id: users.worker },
      { action: "viewed", actor_user_id: users.admin },
    ]);
  });

  it("refuses documents the caller can't see, other organisations and bad actions", async () => {
    await expect(log("worker", "w2Qual")).rejects.toThrow(/Document not found/);
    await expect(log("worker", "wHidden")).rejects.toThrow(/Document not found/);
    await expect(log("otherAdmin", "wQual")).rejects.toThrow(/Document not found/);
    await expect(log("admin", "wQual", "edited")).rejects.toThrow(/Invalid action/);
    await expect(asUser(db, users.worker, (tx) => tx.query("insert into public.document_access_events (organisation_id, document_id, employee_id, actor_user_id, action) values ($1,$2,$2,$3,'viewed')", [org, docs.wQual, users.worker]))).rejects.toThrow(/permission denied/);
  });

  it("shows the history only to people with audit.view who can see the document", async () => {
    const hist = (u: string) => asUser(db, users[u], async (tx) => (await tx.query<{ action: string }>("select action from public.document_access_history($1)", [docs.wQual])).rows);
    expect((await hist("admin")).map((r) => r.action)).toEqual(["viewed", "downloaded", "viewed"]);
    expect(await hist("worker")).toEqual([]);
    expect(await hist("otherAdmin")).toEqual([]);
    expect(await asUser(db, users.worker, async (tx) => (await tx.query("select * from public.document_access_events")).rows)).toEqual([]);
  });
});
