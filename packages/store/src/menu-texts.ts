import type { Sql } from "./client.js";
import { logActivity } from "./auth/activity.js";
import { saveText, type EditResult } from "./edits.js";

export type TextEntry = {
  key: string;
  page: string | null;
  description: string | null;
  defaultValue: string;
  /** What the site shows: the edited value, or the code's default. */
  value: string;
  edited: boolean;
  multiline: boolean;
  maxLength: number | null;
  updatedAt: Date;
};

/** Every text the code uses (orphans left out), by page and key. */
export async function listTexts(sql: Sql): Promise<TextEntry[]> {
  const rows = await sql<
    {
      key: string;
      page: string | null;
      description: string | null;
      default_value: string;
      value: string | null;
      multiline: boolean;
      max_length: number | null;
      updated_at: Date;
    }[]
  >`
    SELECT key, page, description, default_value, value, multiline, max_length, updated_at
    FROM stilus.texts WHERE orphaned_at IS NULL ORDER BY page NULLS LAST, key`;
  return rows.map((row) => ({
    key: row.key,
    page: row.page,
    description: row.description,
    defaultValue: row.default_value,
    value: row.value ?? row.default_value,
    edited: row.value !== null,
    multiline: row.multiline,
    maxLength: row.max_length,
    updatedAt: row.updated_at,
  }));
}

export type VersionEntry = {
  id: string;
  value: string;
  isDefault: boolean;
  imported: boolean;
  email: string | null;
  createdAt: Date;
};

export async function textHistory(sql: Sql, key: string, limit = 50): Promise<VersionEntry[]> {
  const rows = await sql<
    {
      id: string;
      value: string;
      is_default: boolean;
      imported: boolean;
      email: string | null;
      created_at: Date;
    }[]
  >`
    SELECT v.id, v.value, v.is_default, v.imported, e.email, v.created_at
    FROM stilus.text_versions v LEFT JOIN stilus.editors e ON e.id = v.editor_id
    WHERE v.key = ${key} ORDER BY v.created_at DESC, v.id DESC LIMIT ${limit}`;
  return rows.map((row) => ({
    id: String(row.id),
    value: row.value,
    isDefault: row.is_default,
    imported: row.imported,
    email: row.email,
    createdAt: row.created_at,
  }));
}

/**
 * Puts an older version back as a new edit (history is never rewritten). Restoring the original
 * default makes the text follow the code again.
 */
export async function restoreVersion(
  sql: Sql,
  input: { key: string; versionId: string; editorId: string },
): Promise<EditResult> {
  const [version] = await sql<{ value: string; is_default: boolean }[]>`
    SELECT value, is_default FROM stilus.text_versions
    WHERE id = ${input.versionId} AND key = ${input.key}`;
  if (!version) {
    return { ok: false, error: "not_found", message: "Versão não encontrada." };
  }
  if (!version.is_default) {
    return saveText(sql, { key: input.key, value: version.value, editorId: input.editorId });
  }
  return sql.begin(async (tx): Promise<EditResult> => {
    const [text] = await tx<{ default_value: string; value: string | null }[]>`
      SELECT default_value, value FROM stilus.texts WHERE key = ${input.key} FOR UPDATE`;
    if (!text) return { ok: false, error: "not_found", message: "Texto não encontrado." };
    if (text.value === null) {
      return { ok: true, key: input.key, value: text.default_value, changed: false };
    }
    await tx`UPDATE stilus.texts SET value = NULL, updated_at = now() WHERE key = ${input.key}`;
    await tx`
      INSERT INTO stilus.text_versions (key, value, is_default, editor_id)
      VALUES (${input.key}, ${text.default_value}, true, ${input.editorId})`;
    await logActivity(tx, {
      editorId: input.editorId,
      action: "text.restored_default",
      detail: { key: input.key },
    });
    return { ok: true, key: input.key, value: text.default_value, changed: true };
  });
}
