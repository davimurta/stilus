import type { Sql } from "./client.js";
import { MIGRATIONS, type Migration } from "./migrations.js";

/** Serializes concurrent `migrate()` calls across processes ("stilus" in ASCII). */
const LOCK_ID = 0x7374696c7573;

/**
 * Applies the pending migrations in one transaction and returns their ids. Safe to run from
 * several processes at once: they queue on an advisory lock and only the first applies anything.
 */
export async function migrate(
  sql: Sql,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<string[]> {
  return sql.begin(async (tx) => {
    await tx`SELECT pg_advisory_xact_lock(${String(LOCK_ID)}::bigint)`;
    await tx`CREATE SCHEMA IF NOT EXISTS stilus`;
    await tx`
      CREATE TABLE IF NOT EXISTS stilus.schema_migrations (
        id text PRIMARY KEY,
        applied_at timestamptz NOT NULL DEFAULT now()
      )`;
    const rows = await tx<{ id: string }[]>`SELECT id FROM stilus.schema_migrations`;
    const done = new Set(rows.map((row) => row.id));
    const known = new Set(migrations.map((migration) => migration.id));
    const unknown = [...done].filter((id) => !known.has(id));
    if (unknown.length > 0) {
      throw new Error(
        `The database was migrated by a newer Stilus (${unknown.join(", ")}). Update the packages.`,
      );
    }

    const applied: string[] = [];
    for (const migration of migrations) {
      if (done.has(migration.id)) continue;
      await tx.unsafe(migration.sql);
      await tx`INSERT INTO stilus.schema_migrations (id) VALUES (${migration.id})`;
      applied.push(migration.id);
    }
    return applied;
  });
}

/** Ids of the migrations not applied yet (the schema may not exist). */
export async function pendingMigrations(
  sql: Sql,
  migrations: readonly Migration[] = MIGRATIONS,
): Promise<string[]> {
  const [table] = await sql<{ exists: boolean }[]>`
    SELECT to_regclass('stilus.schema_migrations') IS NOT NULL AS exists`;
  if (!table?.exists) return migrations.map((migration) => migration.id);
  const rows = await sql<{ id: string }[]>`SELECT id FROM stilus.schema_migrations`;
  const done = new Set(rows.map((row) => row.id));
  return migrations.filter((migration) => !done.has(migration.id)).map((m) => m.id);
}
