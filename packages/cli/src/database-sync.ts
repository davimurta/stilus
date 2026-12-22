import type { SyncKey } from "@davimurta/stilus-shared";
import { createClient, migrate, syncTexts } from "@davimurta/stilus-store";
import type { Io } from "./run.js";

/**
 * `stilus sync` with the site's own database: applies pending migrations, then registers the
 * keys. Safe in CI before every build.
 */
export async function syncToDatabase(keys: SyncKey[], io: Io): Promise<number> {
  let sql;
  try {
    sql = createClient(io.env.STILUS_DATABASE_URL ?? "", { max: 1 });
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return 1;
  }
  try {
    for (const id of await migrate(sql)) io.out(`applied  ${id}`);
    const synced = await syncTexts(sql, keys);
    io.out(
      `Synced ${keys.length} text(s): ${synced.created.length} created, ` +
        `${synced.orphaned.length} orphaned, ${synced.unchanged.length} unchanged.`,
    );
    for (const key of synced.created) io.out(`  + ${key}`);
    for (const key of synced.orphaned) io.out(`  - ${key} (orphan)`);
    return 0;
  } catch (error) {
    // Never echo the URL: it carries the database password.
    io.err(`Sync failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
