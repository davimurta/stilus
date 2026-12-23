import type { Sql } from "./client.js";
import { logActivity } from "./auth/activity.js";
import { checkTextValue } from "./edits.js";

export type ImportResult = {
  /** Values copied from the panel. */
  imported: string[];
  /** The panel had the code's default (or this site already shows the same value). */
  unchanged: string[];
  /** Already edited in this site: never overwritten. */
  kept: string[];
  /** Not registered here (run `stilus sync` first) or orphaned. */
  unknown: string[];
  /** Refused by this site's rules (limit, single line): stays at the default. */
  invalid: { key: string; message: string }[];
};

/**
 * Copies edited values from the central panel (0.2) into this site's database. Only keys
 * registered by `stilus sync` are touched, and a text already edited here is kept, so running it
 * again changes nothing. Each value becomes a version marked `imported`, after the code's
 * default, so it can be undone back to the code.
 */
export async function importTexts(sql: Sql, values: Record<string, string>): Promise<ImportResult> {
  const result: ImportResult = { imported: [], unchanged: [], kept: [], unknown: [], invalid: [] };
  await sql.begin(async (tx) => {
    const rows = await tx<
      {
        key: string;
        default_value: string;
        value: string | null;
        multiline: boolean;
        max_length: number | null;
        orphaned: boolean;
        updated_at: Date;
      }[]
    >`
      SELECT key, default_value, value, multiline, max_length,
             orphaned_at IS NOT NULL AS orphaned, updated_at
      FROM stilus.texts WHERE key = ANY(${Object.keys(values)}) FOR UPDATE`;
    const byKey = new Map(rows.map((row) => [row.key, row]));

    for (const key of Object.keys(values).sort()) {
      const text = byKey.get(key);
      const raw = values[key] ?? "";
      if (!text || text.orphaned) {
        result.unknown.push(key);
        continue;
      }
      const checked = checkTextValue(raw, {
        multiline: text.multiline,
        maxLength: text.max_length,
      });
      const current = text.value ?? text.default_value;
      if (checked.ok && checked.value === current) {
        result.unchanged.push(key);
        continue;
      }
      if (text.value !== null) {
        result.kept.push(key);
        continue;
      }
      if (!checked.ok) {
        result.invalid.push({ key, message: checked.message });
        continue;
      }
      const [anyVersion] = await tx`SELECT 1 FROM stilus.text_versions WHERE key = ${key} LIMIT 1`;
      if (!anyVersion) {
        await tx`
          INSERT INTO stilus.text_versions (key, value, is_default, created_at)
          VALUES (${key}, ${text.default_value}, true, ${text.updated_at})`;
      }
      await tx`UPDATE stilus.texts SET value = ${checked.value}, updated_at = now() WHERE key = ${key}`;
      await tx`
        INSERT INTO stilus.text_versions (key, value, imported)
        VALUES (${key}, ${checked.value}, true)`;
      result.imported.push(key);
    }
    if (result.imported.length > 0) {
      await logActivity(tx, {
        action: "texts.imported",
        detail: { count: result.imported.length },
      });
    }
  });
  return result;
}
