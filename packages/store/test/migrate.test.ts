import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { MIGRATIONS, migrate, pendingMigrations } from "../src/index.js";
import { resetStilusSchema, testClient } from "./helpers.js";

const sql = testClient();

beforeEach(async () => {
  await resetStilusSchema(sql);
  await sql`DROP TABLE IF EXISTS public.texts`;
});

afterAll(async () => {
  await sql`DROP TABLE IF EXISTS public.texts`;
  await sql.end();
});

const tables = async () =>
  (
    await sql<{ table_name: string }[]>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'stilus' ORDER BY table_name`
  ).map((row) => row.table_name);

describe("migrate", () => {
  it("creates every table in the stilus schema of an empty database", async () => {
    expect(await pendingMigrations(sql)).toEqual(["0001_initial"]);
    expect(await migrate(sql)).toEqual(["0001_initial"]);
    expect(await tables()).toEqual([
      "activity",
      "editors",
      "ip_failures",
      "login_challenges",
      "recovery_codes",
      "schema_migrations",
      "sessions",
      "text_versions",
      "texts",
    ]);
    expect(await pendingMigrations(sql)).toEqual([]);
  });

  it("does nothing the second time", async () => {
    await migrate(sql);
    expect(await migrate(sql)).toEqual([]);
  });

  it("applies once when several processes run it at the same time", async () => {
    const others = [testClient(1), testClient(1), testClient(1)];
    try {
      const results = await Promise.all(others.map((client) => migrate(client)));
      expect(results.flat()).toEqual(["0001_initial"]);
    } finally {
      await Promise.all(others.map((client) => client.end()));
    }
  });

  it("leaves the site's own tables alone, even with the same names", async () => {
    await sql`CREATE TABLE public.texts (id serial PRIMARY KEY, body text)`;
    await sql`INSERT INTO public.texts (body) VALUES ('site data')`;
    await migrate(sql);
    expect(await sql`SELECT body FROM public.texts`).toEqual([{ body: "site data" }]);
  });

  it("refuses a database migrated by a newer version", async () => {
    await migrate(sql);
    await sql`INSERT INTO stilus.schema_migrations (id) VALUES ('9999_future')`;
    await expect(migrate(sql)).rejects.toThrow(/newer Stilus \(9999_future\)/);
  });

  it("rolls back every migration of the run when one fails", async () => {
    const broken = [...MIGRATIONS, { id: "0002_broken", sql: "SELECT * FROM missing_table" }];
    await expect(migrate(sql, broken)).rejects.toThrow();
    expect(await pendingMigrations(sql)).toEqual(["0001_initial"]);
  });
});

describe("schema", () => {
  beforeEach(async () => {
    await migrate(sql);
  });

  const editor = (email: string, role = "editor") =>
    sql`INSERT INTO stilus.editors (email, role, password_hash) VALUES (${email}, ${role}, 'x')`;

  it("keeps editor emails unique regardless of case", async () => {
    await editor("Ana@Example.com");
    await expect(editor("ana@example.com")).rejects.toThrow(/editors_email_key/);
  });

  it("accepts only the owner and editor roles", async () => {
    await editor("owner@example.com", "owner");
    await expect(editor("x@example.com", "admin")).rejects.toThrow(/check/i);
  });

  it("deletes versions, sessions and codes with their owner", async () => {
    await sql`INSERT INTO stilus.texts (key, default_value) VALUES ('home.a', 'Oi')`;
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO stilus.editors (email, role, password_hash)
      VALUES ('a@example.com', 'owner', 'x') RETURNING id`;
    if (!row) throw new Error("editor not created");
    const id = row.id;
    await sql`INSERT INTO stilus.text_versions (key, value, editor_id) VALUES ('home.a', 'Olá', ${id})`;
    await sql`INSERT INTO stilus.sessions (token_hash, editor_id, expires_at)
      VALUES ('h', ${id}, now() + interval '1 hour')`;
    await sql`INSERT INTO stilus.recovery_codes (editor_id, code_hash) VALUES (${id}, 'c')`;
    await sql`DELETE FROM stilus.editors WHERE id = ${id}`;
    expect(await sql`SELECT editor_id FROM stilus.text_versions`).toEqual([{ editor_id: null }]);
    expect(await sql`SELECT 1 FROM stilus.sessions`).toHaveLength(0);
    expect(await sql`SELECT 1 FROM stilus.recovery_codes`).toHaveLength(0);
  });
});
