import type { Sql } from "../client.js";
import { logActivity } from "./activity.js";
import {
  DEFAULT_PASSWORD_COST,
  burnPasswordCheck,
  hashPassword,
  sha256,
  verifyPassword,
} from "./crypto.js";
import {
  EditorNotFoundError,
  createEditor,
  normalizeEmail,
  resetEditorAccess,
  type Role,
} from "./editors.js";
import type { RequestContext } from "./login.js";
import { checkPasswordPolicy, type PasswordProblem } from "./password-policy.js";
import { generateRecoveryCodes, hashRecoveryCode } from "./recovery.js";
import { EMAIL_LIMIT, clearThrottle, emailKey, isLocked, recordFailure } from "./throttle.js";

export type ConfirmError = "invalid_password" | "too_many_attempts";

type Clock = { now?: () => Date; passwordCost?: number };

/**
 * Sensitive actions ask for the current password again, so a stolen session alone cannot change
 * the password, the recovery codes or other editors. Failures count towards the email lock.
 */
export async function confirmPassword(
  sql: Sql,
  editorId: string,
  password: string,
  ctx: RequestContext,
  { now: clock = () => new Date(), passwordCost = DEFAULT_PASSWORD_COST }: Clock = {},
): Promise<{ ok: true; email: string } | { ok: false; error: ConfirmError }> {
  const now = clock();
  const [editor] = await sql<{ email: string; password_hash: string }[]>`
    SELECT email, password_hash FROM stilus.editors WHERE id = ${editorId} AND disabled_at IS NULL`;
  if (!editor) {
    await burnPasswordCheck(password, passwordCost);
    return { ok: false, error: "invalid_password" };
  }
  const key = emailKey(normalizeEmail(editor.email));
  if (await isLocked(sql, key, now)) {
    await burnPasswordCheck(password, passwordCost);
    return { ok: false, error: "too_many_attempts" };
  }
  if (!(await verifyPassword(password, editor.password_hash))) {
    const locked = await recordFailure(sql, key, EMAIL_LIMIT, now);
    await logActivity(sql, { editorId, action: "password.confirm_failed", ...ctx });
    if (locked) {
      // A lock also ends the sessions: whoever is guessing may be holding one.
      await sql`DELETE FROM stilus.sessions WHERE editor_id = ${editorId}`;
      return { ok: false, error: "too_many_attempts" };
    }
    return { ok: false, error: "invalid_password" };
  }
  return { ok: true, email: editor.email };
}

export type AccountSummary = {
  email: string;
  role: Role;
  passwordChangedAt: Date;
  recoveryCodesLeft: number;
  /** The login before the current one, so the editor can spot one that was not theirs. */
  previousLogin: { at: Date; ip: string | null } | null;
};

export async function getAccount(sql: Sql, editorId: string): Promise<AccountSummary | null> {
  const [editor] = await sql<
    { email: string; role: Role; password_changed_at: Date; codes_left: number }[]
  >`
    SELECT e.email, e.role, e.password_changed_at,
      (SELECT count(*)::int FROM stilus.recovery_codes r
        WHERE r.editor_id = e.id AND r.used_at IS NULL) AS codes_left
    FROM stilus.editors e WHERE e.id = ${editorId}`;
  if (!editor) return null;
  const logins = await sql<{ created_at: Date; ip: string | null }[]>`
    SELECT created_at, ip FROM stilus.activity
    WHERE editor_id = ${editorId} AND action = 'login.succeeded'
    ORDER BY created_at DESC LIMIT 2`;
  const previous = logins[1];
  return {
    email: editor.email,
    role: editor.role,
    passwordChangedAt: editor.password_changed_at,
    recoveryCodesLeft: editor.codes_left,
    previousLogin: previous ? { at: previous.created_at, ip: previous.ip } : null,
  };
}

/** Changes the editor's own password and ends every other session of theirs. */
export async function changePassword(
  sql: Sql,
  input: { editorId: string; currentPassword: string; newPassword: string; sessionToken: string },
  ctx: RequestContext,
  options: Clock = {},
): Promise<{ ok: true } | { ok: false; error: ConfirmError | PasswordProblem }> {
  const confirmed = await confirmPassword(sql, input.editorId, input.currentPassword, ctx, options);
  if (!confirmed.ok) return confirmed;
  const problem = checkPasswordPolicy(input.newPassword, confirmed.email);
  if (problem) return { ok: false, error: problem };
  const hash = await hashPassword(input.newPassword, options.passwordCost ?? DEFAULT_PASSWORD_COST);
  await sql.begin(async (tx) => {
    await tx`
      UPDATE stilus.editors SET password_hash = ${hash}, must_change_password = false,
        password_changed_at = now()
      WHERE id = ${input.editorId}`;
    await tx`
      DELETE FROM stilus.sessions
      WHERE editor_id = ${input.editorId} AND token_hash <> ${sha256(input.sessionToken)}`;
    await logActivity(tx, { editorId: input.editorId, action: "password.changed", ...ctx });
  });
  return { ok: true };
}

/** New recovery codes (shown once); the old ones stop working. */
export async function regenerateRecoveryCodes(
  sql: Sql,
  editorId: string,
  ctx: RequestContext,
): Promise<string[]> {
  const codes = generateRecoveryCodes();
  await sql.begin(async (tx) => {
    await tx`DELETE FROM stilus.recovery_codes WHERE editor_id = ${editorId}`;
    for (const code of codes) {
      await tx`
        INSERT INTO stilus.recovery_codes (editor_id, code_hash)
        VALUES (${editorId}, ${hashRecoveryCode(code)})`;
    }
    await logActivity(tx, { editorId, action: "recovery_codes.regenerated", ...ctx });
  });
  return codes;
}

export type ManagedEditor = {
  id: string;
  email: string;
  role: Role;
  twoFactor: boolean;
  mustChangePassword: boolean;
  locked: boolean;
  lastLoginAt: Date | null;
  disabledAt: Date | null;
};

export async function listManagedEditors(sql: Sql, now = new Date()): Promise<ManagedEditor[]> {
  const rows = await sql<
    {
      id: string;
      email: string;
      role: Role;
      two_factor: boolean;
      must_change_password: boolean;
      locked: boolean;
      last_login_at: Date | null;
      disabled_at: Date | null;
    }[]
  >`
    SELECT e.id, e.email, e.role, e.totp_enabled_at IS NOT NULL AS two_factor,
      e.must_change_password, coalesce(t.locked_until > ${now}, false) AS locked,
      e.last_login_at, e.disabled_at
    FROM stilus.editors e
    LEFT JOIN stilus.throttles t ON t.key = 'email:' || lower(e.email)
    ORDER BY e.role DESC, e.email`;
  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    role: row.role,
    twoFactor: row.two_factor,
    mustChangePassword: row.must_change_password,
    locked: row.locked,
    lastLoginAt: row.last_login_at,
    disabledAt: row.disabled_at,
  }));
}

export type ManageError = "not_found" | "self" | "last_owner" | "exists" | "invalid_email";

async function findTarget(sql: Sql, editorId: string) {
  const [row] = await sql<{ id: string; email: string; role: Role; disabled_at: Date | null }[]>`
    SELECT id, email, role, disabled_at FROM stilus.editors WHERE id = ${editorId}`;
  return row;
}

/** Owner: invites an editor; the temporary password is shown once to the owner. */
export async function inviteEditor(
  sql: Sql,
  input: { email: string; role: Role; byEditorId: string },
  options: Clock = {},
): Promise<
  { ok: true; email: string; temporaryPassword: string } | { ok: false; error: ManageError }
> {
  try {
    const created = await createEditor(
      sql,
      { email: input.email, role: input.role },
      options.passwordCost ? { passwordCost: options.passwordCost } : {},
    );
    await logActivity(sql, {
      editorId: input.byEditorId,
      action: "editor.invited",
      detail: { email: created.email, role: input.role },
    });
    return { ok: true, email: created.email, temporaryPassword: created.temporaryPassword ?? "" };
  } catch (error) {
    if ((error as Error).name === "EditorExistsError") return { ok: false, error: "exists" };
    if ((error as Error).message.startsWith("Invalid email"))
      return { ok: false, error: "invalid_email" };
    throw error;
  }
}

/** Owner: new temporary password for another editor (optionally removing their authenticator). */
export async function resetOtherEditor(
  sql: Sql,
  input: { editorId: string; twoFactor: boolean; byEditorId: string },
  options: Clock = {},
): Promise<
  { ok: true; email: string; temporaryPassword: string } | { ok: false; error: ManageError }
> {
  if (input.editorId === input.byEditorId) return { ok: false, error: "self" };
  const target = await findTarget(sql, input.editorId);
  if (!target) return { ok: false, error: "not_found" };
  try {
    const { temporaryPassword } = await resetEditorAccess(
      sql,
      { email: target.email, twoFactor: input.twoFactor, byEditorId: input.byEditorId },
      options.passwordCost ? { passwordCost: options.passwordCost } : {},
    );
    return { ok: true, email: target.email, temporaryPassword };
  } catch (error) {
    if (error instanceof EditorNotFoundError) return { ok: false, error: "not_found" };
    throw error;
  }
}

/** Owner: disables (ending their sessions) or enables another editor. The last owner stays. */
export async function setEditorDisabled(
  sql: Sql,
  input: { editorId: string; disabled: boolean; byEditorId: string },
): Promise<{ ok: true } | { ok: false; error: ManageError }> {
  if (input.editorId === input.byEditorId) return { ok: false, error: "self" };
  return sql.begin(async (tx) => {
    const [target] = await tx<{ email: string; role: Role }[]>`
      SELECT email, role FROM stilus.editors WHERE id = ${input.editorId} FOR UPDATE`;
    if (!target) return { ok: false, error: "not_found" } as const;
    if (input.disabled && target.role === "owner") {
      const [others] = await tx<{ count: number }[]>`
        SELECT count(*)::int AS count FROM stilus.editors
        WHERE role = 'owner' AND disabled_at IS NULL AND id <> ${input.editorId}`;
      if ((others?.count ?? 0) === 0) return { ok: false, error: "last_owner" } as const;
    }
    await tx`
      UPDATE stilus.editors SET disabled_at = ${input.disabled ? new Date() : null}
      WHERE id = ${input.editorId}`;
    if (input.disabled) {
      await tx`DELETE FROM stilus.sessions WHERE editor_id = ${input.editorId}`;
      await tx`DELETE FROM stilus.login_challenges WHERE editor_id = ${input.editorId}`;
    }
    await logActivity(tx, {
      editorId: input.byEditorId,
      action: input.disabled ? "editor.disabled" : "editor.enabled",
      detail: { email: target.email },
    });
    return { ok: true } as const;
  });
}

/** Owner: lifts the login lock of another editor's email. */
export async function unlockEditor(
  sql: Sql,
  input: { editorId: string; byEditorId: string },
): Promise<{ ok: true } | { ok: false; error: ManageError }> {
  const target = await findTarget(sql, input.editorId);
  if (!target) return { ok: false, error: "not_found" };
  await clearThrottle(sql, emailKey(normalizeEmail(target.email)));
  await logActivity(sql, {
    editorId: input.byEditorId,
    action: "editor.unlocked",
    detail: { email: target.email },
  });
  return { ok: true };
}

export type ActivityEntry = {
  id: string;
  action: string;
  email: string | null;
  detail: Record<string, unknown>;
  ip: string | null;
  createdAt: Date;
};

export async function recentActivity(sql: Sql, limit = 50): Promise<ActivityEntry[]> {
  const rows = await sql<
    {
      id: string;
      action: string;
      email: string | null;
      detail: Record<string, unknown>;
      ip: string | null;
      created_at: Date;
    }[]
  >`
    SELECT a.id, a.action, e.email, a.detail, a.ip, a.created_at
    FROM stilus.activity a LEFT JOIN stilus.editors e ON e.id = a.editor_id
    ORDER BY a.created_at DESC, a.id DESC LIMIT ${limit}`;
  return rows.map((row) => ({
    id: String(row.id),
    action: row.action,
    email: row.email,
    detail: row.detail,
    ip: row.ip,
    createdAt: row.created_at,
  }));
}
