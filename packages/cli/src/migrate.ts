import { createClient, migrate } from "@davimurta/stilus-store";
import type { Io } from "./run.js";

/** `stilus migrate`: creates or updates the `stilus` schema in the site's database. */
export async function runMigrate(io: Io): Promise<number> {
  const url = io.env.STILUS_DATABASE_URL;
  if (!url) {
    io.err("Missing STILUS_DATABASE_URL (the site's Postgres, in .env.local or the environment).");
    return 1;
  }
  let sql;
  try {
    sql = createClient(url, { max: 1 });
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return 1;
  }
  try {
    const applied = await migrate(sql);
    if (applied.length === 0) io.out("The database is up to date.");
    for (const id of applied) io.out(`applied  ${id}`);
    return 0;
  } catch (error) {
    // Never echo the URL: it carries the database password.
    io.err(`Migration failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
