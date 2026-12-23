import "server-only";
import { textKeySchema } from "@davimurta/stilus-shared";
import {
  changePassword,
  confirmAuthenticatorChange,
  confirmPassword,
  createSecretBox,
  getAccount,
  inviteEditor,
  listManagedEditors,
  listTexts,
  recentActivity,
  regenerateRecoveryCodes,
  resetOtherEditor,
  restoreVersion,
  setEditorDisabled,
  startAuthenticatorChange,
  textHistory,
  unlockEditor,
  type AuthenticatorChangeError,
  type ConfirmError,
  type ManageError,
  type PasswordProblem,
  type SessionEditor,
  type Sql,
} from "@davimurta/stilus-store";
import { z } from "zod";
import type { AuthConfig } from "./config.js";
import { clearedDatabaseCookies, readCookie, sessionCookieName } from "./cookies.js";
import {
  clientIp,
  error,
  issuerFor,
  json,
  qrRows,
  readBody,
  sessionEditor,
  type DatabaseRouteOptions,
} from "./database-auth.js";
import { TEXTS_CACHE_TAG, getSql } from "./database-texts.js";

const password = z.string().min(1).max(256);
const editorId = z.uuid();

const schemas = {
  "menu/overview": z.object({}),
  "menu/history": z.object({ key: textKeySchema }),
  "menu/restore": z.object({ key: textKeySchema, versionId: z.string().regex(/^\d{1,18}$/) }),
  "menu/password": z.object({ currentPassword: password, newPassword: z.string().max(512) }),
  "menu/recovery-codes": z.object({ password }),
  "menu/two-factor/start": z.object({ password }),
  "menu/two-factor/confirm": z.object({ code: z.string().regex(/^\d{6}$/) }),
  "menu/editors/invite": z.object({
    password,
    email: z.string().min(3).max(254),
    role: z.enum(["owner", "editor"]),
  }),
  "menu/editors/reset": z.object({ password, editorId, twoFactor: z.boolean() }),
  "menu/editors/disable": z.object({ password, editorId, disabled: z.boolean() }),
  "menu/editors/unlock": z.object({ password, editorId }),
} as const;

type MenuAction = keyof typeof schemas;
const OWNER_ONLY = new Set<string>([
  "menu/editors/invite",
  "menu/editors/reset",
  "menu/editors/disable",
  "menu/editors/unlock",
]);

const confirmErrors: Record<ConfirmError, [number, string]> = {
  invalid_password: [403, "Senha atual incorreta."],
  too_many_attempts: [429, "Muitas tentativas. Por segurança, você saiu e precisa entrar de novo."],
};
const passwordErrors: Record<PasswordProblem, string> = {
  too_short: "A nova senha precisa ter pelo menos 12 caracteres.",
  too_long: "A nova senha pode ter no máximo 128 caracteres.",
  same_as_email: "A nova senha não pode ser igual ao e-mail.",
};
const authenticatorErrors: Record<AuthenticatorChangeError, [number, string]> = {
  not_started: [409, "Comece a troca do app autenticador de novo."],
  expired: [409, "O tempo para confirmar acabou. Comece a troca de novo."],
  invalid_code: [400, "Código incorreto. Use o código do app novo."],
  too_many_attempts: confirmErrors.too_many_attempts,
};
const manageErrors: Record<ManageError, [number, string]> = {
  not_found: [404, "Editor não encontrado."],
  self: [409, "Use “Minha conta” para mudar o seu próprio acesso."],
  last_owner: [409, "O site precisa de pelo menos um dono ativo."],
  exists: [409, "Já existe um editor com esse e-mail."],
  invalid_email: [400, "E-mail inválido."],
};

function confirmFailure(request: Request, failure: ConfirmError) {
  const [status, message] = confirmErrors[failure];
  return error(
    status,
    failure,
    message,
    failure === "too_many_attempts" ? clearedDatabaseCookies(request) : [],
  );
}

const isMenuAction = (action: string): action is MenuAction => Object.hasOwn(schemas, action);

/**
 * The editor bar's menu (0.3.0): texts and their history for every editor; account settings;
 * editors and activity for owners. Sensitive actions ask for the current password again.
 */
export async function handleDatabaseMenu(
  action: string,
  request: Request,
  config: AuthConfig,
  revalidate: (tag: string) => void,
  options: DatabaseRouteOptions = {},
): Promise<Response | null> {
  if (!isMenuAction(action)) return null;
  const editor = await sessionEditor(request, config, options);
  if (!editor) {
    return error(
      401,
      "unauthorized",
      "Entre novamente para editar.",
      clearedDatabaseCookies(request),
    );
  }
  if (OWNER_ONLY.has(action) && editor.role !== "owner") {
    return error(403, "forbidden", "Só o dono do site pode gerenciar editores.");
  }
  const body = await readBody(request, schemas[action]);
  if (!body) return error(400, "invalid_request", "Dados inválidos.");

  const sql = options.sql ?? getSql(config.databaseUrl);
  const ctx = { ip: clientIp(request), userAgent: request.headers.get("user-agent") };
  const cost = {
    ...(options.now ? { now: options.now } : {}),
    ...(options.passwordCost ? { passwordCost: options.passwordCost } : {}),
  };
  const confirm = async (value: string) => confirmPassword(sql, editor.id, value, ctx, cost);

  switch (action) {
    case "menu/overview":
      return json(await overview(sql, editor, options.now?.() ?? new Date()));
    case "menu/history": {
      const { key } = body as z.infer<(typeof schemas)["menu/history"]>;
      return json({ versions: await textHistory(sql, key) });
    }
    case "menu/restore": {
      const { key, versionId } = body as z.infer<(typeof schemas)["menu/restore"]>;
      const result = await restoreVersion(sql, { key, versionId, editorId: editor.id });
      if (!result.ok) return error(404, result.error, result.message);
      if (result.changed) revalidate(TEXTS_CACHE_TAG);
      return json({ key: result.key, value: result.value, changed: result.changed });
    }
    case "menu/password": {
      const input = body as z.infer<(typeof schemas)["menu/password"]>;
      const result = await changePassword(
        sql,
        {
          editorId: editor.id,
          currentPassword: input.currentPassword,
          newPassword: input.newPassword,
          sessionToken: readCookie(request, sessionCookieName(request)) ?? "",
        },
        ctx,
        cost,
      );
      if (result.ok) return json({ ok: true });
      if (result.error === "invalid_password" || result.error === "too_many_attempts") {
        return confirmFailure(request, result.error);
      }
      return error(400, result.error, passwordErrors[result.error]);
    }
    case "menu/recovery-codes": {
      const confirmed = await confirm((body as { password: string }).password);
      if (!confirmed.ok) return confirmFailure(request, confirmed.error);
      return json({ recoveryCodes: await regenerateRecoveryCodes(sql, editor.id, ctx) });
    }
    case "menu/two-factor/start": {
      const confirmed = await confirm((body as { password: string }).password);
      if (!confirmed.ok) return confirmFailure(request, confirmed.error);
      const started = await startAuthenticatorChange(
        sql,
        editor.id,
        { issuer: issuerFor(request) },
        { secretBox: createSecretBox(config.secret), ...(options.now ? { now: options.now } : {}) },
      );
      if (!started.ok) return error(404, started.error, "Editor não encontrado.");
      return json({ secret: started.secret, uri: started.uri, qr: qrRows(started.uri) });
    }
    case "menu/two-factor/confirm": {
      const result = await confirmAuthenticatorChange(
        sql,
        {
          editorId: editor.id,
          code: (body as { code: string }).code,
          sessionToken: readCookie(request, sessionCookieName(request)) ?? "",
        },
        ctx,
        { secretBox: createSecretBox(config.secret), ...(options.now ? { now: options.now } : {}) },
      );
      if (result.ok) return json({ recoveryCodes: result.recoveryCodes });
      const [status, text] = authenticatorErrors[result.error];
      return error(
        status,
        result.error,
        text,
        result.error === "too_many_attempts" ? clearedDatabaseCookies(request) : [],
      );
    }
    default:
      return manage(action, body, sql, editor, confirm, request, cost);
  }
}

async function overview(sql: Sql, editor: SessionEditor, now: Date) {
  const [account, texts] = await Promise.all([getAccount(sql, editor.id), listTexts(sql)]);
  if (editor.role !== "owner") return { account, texts };
  const [editors, activity] = await Promise.all([
    listManagedEditors(sql, now),
    recentActivity(sql, 50),
  ]);
  return { account, texts, editors, activity, selfId: editor.id };
}

async function manage(
  action: MenuAction,
  body: unknown,
  sql: Sql,
  editor: SessionEditor,
  confirm: (password: string) => ReturnType<typeof confirmPassword>,
  request: Request,
  cost: { passwordCost?: number },
): Promise<Response> {
  const input = body as { password: string; editorId?: string };
  const confirmed = await confirm(input.password);
  if (!confirmed.ok) return confirmFailure(request, confirmed.error);

  const result =
    action === "menu/editors/invite"
      ? await inviteEditor(
          sql,
          { ...(body as { email: string; role: "owner" | "editor" }), byEditorId: editor.id },
          cost,
        )
      : action === "menu/editors/reset"
        ? await resetOtherEditor(
            sql,
            {
              editorId: input.editorId ?? "",
              twoFactor: (body as { twoFactor: boolean }).twoFactor,
              byEditorId: editor.id,
            },
            cost,
          )
        : action === "menu/editors/disable"
          ? await setEditorDisabled(sql, {
              editorId: input.editorId ?? "",
              disabled: (body as { disabled: boolean }).disabled,
              byEditorId: editor.id,
            })
          : await unlockEditor(sql, { editorId: input.editorId ?? "", byEditorId: editor.id });

  if (!result.ok) {
    const [status, message] = manageErrors[result.error];
    return error(status, result.error, message);
  }
  return json(result);
}
