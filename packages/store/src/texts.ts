import type { Sql } from "./client.js";

/** Postgres "undefined_table": the schema was never migrated. */
const UNDEFINED_TABLE = "42P01";

export class StoreNotMigratedError extends Error {
  constructor() {
    super("The Stilus tables were not found. Run `stilus migrate`.");
    this.name = "StoreNotMigratedError";
  }
}

async function withSchema<T>(query: () => Promise<T>): Promise<T> {
  try {
    return await query();
  } catch (error) {
    if ((error as { code?: string }).code === UNDEFINED_TABLE) throw new StoreNotMigratedError();
    throw error;
  }
}

/**
 * The edited texts, by key. Texts nobody edited are left out, so the default written in the code
 * wins even if it changed since the last sync. Orphans (gone from the code) are left out too.
 */
export async function readTextValues(sql: Sql): Promise<Record<string, string>> {
  const rows = await withSchema(
    () => sql<{ key: string; value: string }[]>`
      SELECT key, value FROM stilus.texts
      WHERE value IS NOT NULL AND orphaned_at IS NULL ORDER BY key`,
  );
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}
