import type { Sql } from "./client.js";
import { logActivity } from "./auth/activity.js";

/** Hard cap for any text value, whatever the text's own max_length says. */
export const ABSOLUTE_MAX_LENGTH = 10_000;
// Control characters other than line feed. Tab is allowed.
// eslint-disable-next-line no-control-regex -- matching control characters is the point
const FORBIDDEN_CHARACTERS = /[\u0000-\u0008\u000B-\u001F\u007F]/;

export type EditError = "not_found" | "too_long" | "invalid_value" | "nothing_to_undo";

export type EditResult =
  | { ok: true; key: string; value: string; changed: boolean }
  | { ok: false; error: EditError; message: string };

export type ValueCheck =
  { ok: true; value: string } | { ok: false; error: "too_long" | "invalid_value"; message: string };

/**
 * Validates and normalizes a plain-text value. Values are never interpreted as HTML; they are
 * escaped when rendered, so markup is stored as typed.
 */
export function checkTextValue(
  raw: string,
  text: { multiline: boolean; maxLength: number | null },
): ValueCheck {
  const value = raw.replace(/\r\n?/g, "\n");
  const limit = Math.min(text.maxLength ?? ABSOLUTE_MAX_LENGTH, ABSOLUTE_MAX_LENGTH);
  // Characters as people count them (code points), not UTF-16 units.
  if ([...value].length > limit) {
    return {
      ok: false,
      error: "too_long",
      message: `O texto pode ter no máximo ${limit} caracteres.`,
    };
  }
  if (FORBIDDEN_CHARACTERS.test(value)) {
    return { ok: false, error: "invalid_value", message: "O texto contém caracteres inválidos." };
  }
  if (!text.multiline && value.includes("\n")) {
    return { ok: false, error: "invalid_value", message: "Este texto deve ter uma linha só." };
  }
  return { ok: true, value };
}

const notFound = {
  ok: false,
  error: "not_found",
  message: "Texto não encontrado. Rode `stilus sync` para registrar os textos do site.",
} as const;

type TextRow = {
  key: string;
  default_value: string;
  value: string | null;
  multiline: boolean;
  max_length: number | null;
  updated_at: Date;
};

/**
 * Saves a new value and records a version. The first edit also records the value it replaces
 * (marked when it was the code's default), so it can be undone. The caller checks the session.
 */
export async function saveText(
  sql: Sql,
  input: { key: string; value: string; editorId: string },
): Promise<EditResult> {
  return sql.begin(async (tx): Promise<EditResult> => {
    const [text] = await tx<TextRow[]>`
      SELECT key, default_value, value, multiline, max_length, updated_at
      FROM stilus.texts WHERE key = ${input.key} FOR UPDATE`;
    if (!text) return notFound;

    const checked = checkTextValue(input.value, {
      multiline: text.multiline,
      maxLength: text.max_length,
    });
    if (!checked.ok) return checked;
    const current = text.value ?? text.default_value;
    if (checked.value === current) {
      return { ok: true, key: text.key, value: current, changed: false };
    }

    const [anyVersion] =
      await tx`SELECT 1 FROM stilus.text_versions WHERE key = ${text.key} LIMIT 1`;
    if (!anyVersion) {
      await tx`
        INSERT INTO stilus.text_versions (key, value, is_default, created_at)
        VALUES (${text.key}, ${current}, ${text.value === null}, ${text.updated_at})`;
    }
    await tx`
      UPDATE stilus.texts SET value = ${checked.value}, updated_at = now() WHERE key = ${text.key}`;
    await tx`
      INSERT INTO stilus.text_versions (key, value, editor_id)
      VALUES (${text.key}, ${checked.value}, ${input.editorId})`;
    await logActivity(tx, {
      editorId: input.editorId,
      action: "text.updated",
      detail: { key: text.key },
    });
    return { ok: true, key: text.key, value: checked.value, changed: true };
  });
}

/**
 * Restores the previous version: drops the latest and puts the one before it back. Repeated
 * calls walk back until only the original is left; back at the code's default, the text follows
 * the code again.
 */
export async function undoText(
  sql: Sql,
  input: { key: string; editorId: string },
): Promise<EditResult> {
  return sql.begin(async (tx): Promise<EditResult> => {
    const [text] = await tx<TextRow[]>`
      SELECT key, default_value, value, multiline, max_length, updated_at
      FROM stilus.texts WHERE key = ${input.key} FOR UPDATE`;
    if (!text) return notFound;

    const [latest, previous] = await tx<{ id: string; value: string; is_default: boolean }[]>`
      SELECT id, value, is_default FROM stilus.text_versions
      WHERE key = ${text.key} ORDER BY created_at DESC, id DESC LIMIT 2`;
    if (!latest || !previous) {
      return { ok: false, error: "nothing_to_undo", message: "Não há alteração para desfazer." };
    }

    await tx`DELETE FROM stilus.text_versions WHERE id = ${latest.id}`;
    const restored = previous.is_default ? null : previous.value;
    await tx`UPDATE stilus.texts SET value = ${restored}, updated_at = now() WHERE key = ${text.key}`;
    await logActivity(tx, {
      editorId: input.editorId,
      action: "text.undone",
      detail: { key: text.key, undoneValue: latest.value },
    });
    return { ok: true, key: text.key, value: restored ?? text.default_value, changed: true };
  });
}
