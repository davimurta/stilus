import type { Sql } from "./client.js";
import { logActivity } from "./auth/activity.js";

export type StoreSyncKey = {
  key: string;
  defaultValue: string;
  description?: string | undefined;
  page?: string | undefined;
  kind?: "line" | "multiline" | undefined;
  /** `null` clears the limit; absent (older CLIs) keeps it. */
  maxLength?: number | null | undefined;
};

export type StoreSyncResult = { created: string[]; orphaned: string[]; unchanged: string[] };

/**
 * Makes the texts match the keys found in the code, in one transaction.
 * - New keys are created with their default; nobody has edited them, so they follow the code.
 * - Existing keys get fresh metadata and come back if they were orphans. Edited values are kept;
 *   unedited ones keep following the code's default (value stays NULL).
 * - Keys missing from the code become orphans: kept with their history, out of the pages.
 */
export async function syncTexts(sql: Sql, keys: StoreSyncKey[]): Promise<StoreSyncResult> {
  if (keys.length === 0) throw new Error("An empty sync would orphan every text.");
  if (new Set(keys.map((item) => item.key)).size !== keys.length) {
    throw new Error("Duplicate keys in the sync.");
  }
  return sql.begin(async (tx) => {
    // One sync at a time: concurrent CI jobs queue here.
    await tx`LOCK TABLE stilus.texts IN SHARE ROW EXCLUSIVE MODE`;
    const existing = await tx<{ key: string; orphaned: boolean }[]>`
      SELECT key, orphaned_at IS NOT NULL AS orphaned FROM stilus.texts`;
    const known = new Set(existing.map((row) => row.key));
    const incoming = new Set(keys.map((item) => item.key));
    const result: StoreSyncResult = { created: [], orphaned: [], unchanged: [] };

    for (const item of keys) {
      const page = item.page ?? item.key.split(".")[0] ?? null;
      const multiline = item.kind === undefined ? null : item.kind === "multiline";
      if (!known.has(item.key)) {
        await tx`
          INSERT INTO stilus.texts (key, default_value, description, page, multiline, max_length)
          VALUES (${item.key}, ${item.defaultValue}, ${item.description ?? null}, ${page},
                  ${multiline ?? false}, ${item.maxLength ?? null})`;
        result.created.push(item.key);
        continue;
      }
      const keepLimit = item.maxLength === undefined;
      await tx`
        UPDATE stilus.texts SET
          default_value = ${item.defaultValue},
          description = coalesce(${item.description ?? null}, description),
          page = ${page},
          multiline = coalesce(${multiline}::boolean, multiline),
          max_length = CASE WHEN ${keepLimit} THEN max_length ELSE ${item.maxLength ?? null}::int END,
          orphaned_at = NULL
        WHERE key = ${item.key}`;
      result.unchanged.push(item.key);
    }

    const toOrphan = existing
      .filter((row) => !row.orphaned && !incoming.has(row.key))
      .map((row) => row.key);
    if (toOrphan.length > 0) {
      await tx`UPDATE stilus.texts SET orphaned_at = now() WHERE key = ANY(${toOrphan})`;
      result.orphaned = toOrphan;
    }

    await logActivity(tx, {
      action: "texts.synced",
      detail: {
        created: result.created.length,
        orphaned: result.orphaned.length,
        unchanged: result.unchanged.length,
      },
    });
    return result;
  });
}
