import "server-only";
import { textKeySchema } from "@davimurta/stilus-shared";
import { saveText, undoText, type EditError } from "@davimurta/stilus-store";
import { z } from "zod";
import type { AuthConfig } from "./config.js";
import { clearedDatabaseCookies } from "./cookies.js";
import {
  error,
  json,
  readBody,
  sessionEditor,
  type DatabaseRouteOptions,
} from "./database-auth.js";
import { TEXTS_CACHE_TAG, getSql } from "./database-texts.js";

const saveSchema = z.object({ key: textKeySchema, value: z.string().max(40_000) });
const undoSchema = z.object({ key: textKeySchema });

const statusOf: Record<EditError, number> = {
  not_found: 404,
  too_long: 422,
  invalid_value: 422,
  nothing_to_undo: 409,
};

/**
 * Save and undo against the site's own database. Any logged-in editor may edit; the page cache
 * is revalidated in this same process, so the next request already renders the new text.
 */
export async function handleDatabaseEdit(
  action: "save" | "undo",
  request: Request,
  config: AuthConfig,
  revalidate: (tag: string) => void,
  options: DatabaseRouteOptions = {},
): Promise<Response> {
  const editor = await sessionEditor(request, config, options);
  if (!editor) {
    return error(
      401,
      "unauthorized",
      "Entre novamente para editar.",
      clearedDatabaseCookies(request),
    );
  }
  const sql = options.sql ?? getSql(config.databaseUrl);

  const result =
    action === "save"
      ? await (async () => {
          const body = await readBody(request, saveSchema);
          return body ? saveText(sql, { ...body, editorId: editor.id }) : null;
        })()
      : await (async () => {
          const body = await readBody(request, undoSchema);
          return body ? undoText(sql, { key: body.key, editorId: editor.id }) : null;
        })();

  if (!result) return error(400, "invalid_request", "Chave ou texto inválido.");
  if (!result.ok) return error(statusOf[result.error], result.error, result.message);
  if (result.changed) revalidate(TEXTS_CACHE_TAG);
  return json({ key: result.key, value: result.value, changed: result.changed, revalidated: true });
}
