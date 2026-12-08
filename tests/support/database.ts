import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { unstable_splitSqlQuery } from "wrangler";
import { fixtureDomain } from "./fixture-config.ts";

export const circle = "3712670d-12e4-47a4-8613-f7c6620c801e";
export const anotherCircle = "94f47719-d5d1-4486-a072-25c55ea19223";
export const owner = "230470f3-954d-4330-89f0-ef91b08d793a";
export const student = "e6f2cf44-d9da-426e-81e4-6f5aa24c90d2";
export const foreign = "feeecf78-c5e6-4ae8-bba4-c20a904e7d3d";

export const fixtureToken = (id: string) => createHash("sha256").update("local-test-session-" + id).digest("base64url");
export const fixtureActor = (id: string) => ({ id, sessionHash: createHash("sha256").update(fixtureToken(id)).digest("hex") });

export async function seedDatabase(db: D1Database) {
  const folder = new URL("../../db/migrations/", import.meta.url);
  const migrations = (await readdir(folder)).filter(file => file.endsWith(".sql")).sort();
  for (const migration of migrations) {
    const sql = await readFile(new URL(migration, folder), "utf8");
    await db.batch(unstable_splitSqlQuery(sql).map(statement => db.prepare(statement)));
  }

  await db.batch([
    ...[owner, student, foreign].flatMap(id => [
      db.prepare("insert into profiles (id, google_sub, display_name) values (?, ?, ?)").bind(id, `google-${id}`, "学生"),
      db.prepare("insert into sessions values (?, ?, ?, ?)").bind(fixtureActor(id).sessionHash, id, fixtureDomain, Date.now() + 86_400_000),
    ]),
    db.prepare("insert into circles values (?, 'ShibaLab'), (?, '別のサークル')").bind(circle, anotherCircle),
    db.prepare("insert into memberships values (?, ?, 'サークル管理者', 'owner', 'active'), (?, ?, '別サークル管理者', 'owner', 'active')")
      .bind(circle, owner, anotherCircle, foreign),
  ]);
}

export async function testDatabase() {
  const worker = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: "export default { fetch() { return new Response(null); } }",
    compatibilityDate: "2026-12-01", d1Databases: { DB: "shibalab-integration" },
  }));
  try {
    const db = await worker.getD1Database("DB");
    await seedDatabase(db);
    return { db, close: () => worker.dispose() };
  } catch (error) {
    await worker.dispose();
    throw error;
  }
}
