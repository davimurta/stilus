import { randomInt } from "node:crypto";
import type { Sql } from "../client.js";
import { logActivity } from "./activity.js";
import { DEFAULT_PASSWORD_COST, hashPassword } from "./crypto.js";
import { checkPasswordPolicy } from "./password-policy.js";
import { clearThrottle, emailKey } from "./throttle.js";

export type Role = "owner" | "editor";

export class EditorExistsError extends Error {
  constructor(email: string) {
    super(`An editor with the email ${email} already exists.`);
    this.name = "EditorExistsError";
  }
}

export class EditorNotFoundError extends Error {
  constructor(email: string) {
    super(`No editor with the email ${email}.`);
    this.name = "EditorNotFoundError";
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";

/** `xxxxx-xxxxx-xxxxx-xxxxx`: about 99 bits, easy to read aloud. */
export function generateTemporaryPassword(): string {
  return Array.from({ length: 4 }, () =>
    Array.from({ length: 5 }, () => ALPHABET[randomInt(ALPHABET.length)]).join(""),
  ).join("-");
}

export type CreatedEditor = {
  id: string;
  email: string;
  role: Role;
  /** Shown once. Null when a password was given (it does not need to be changed). */
  temporaryPassword: string | null;
};

export async function createEditor(
  sql: Sql,
  input: { email: string; role: Role; password?: string },
  { passwordCost = DEFAULT_PASSWORD_COST }: { passwordCost?: number } = {},
): Promise<CreatedEditor> {
  const email = normalizeEmail(input.email);
  if (!isValidEmail(email)) throw new Error(`Invalid email: ${input.email}`);
  if (input.password !== undefined) {
    const problem = checkPasswordPolicy(input.password, email);
    if (problem) throw new Error(`Password refused: ${problem}.`);
  }
  const temporaryPassword = input.password === undefined ? generateTemporaryPassword() : null;
  const hash = await hashPassword(input.password ?? temporaryPassword ?? "", passwordCost);
  try {
    const [row] = await sql<{ id: string }[]>`
      INSERT INTO stilus.editors (email, role, password_hash, must_change_password)
      VALUES (${email}, ${input.role}, ${hash}, ${temporaryPassword !== null})
      RETURNING id`;
    if (!row) throw new Error("Editor not created.");
    await logActivity(sql, {
      editorId: row.id,
      action: "editor.created",
      detail: { role: input.role },
    });
    return { id: row.id, email, role: input.role, temporaryPassword };
  } catch (error) {
    if ((error as { code?: string }).code === "23505") throw new EditorExistsError(email);
    throw error;
  }
}

export type EditorSummary = {
  id: string;
  email: string;
  role: Role;
  twoFactor: boolean;
  lastLoginAt: Date | null;
  disabledAt: Date | null;
};

export async function listEditors(sql: Sql): Promise<EditorSummary[]> {
  const rows = await sql<
    {
      id: string;
      email: string;
      role: Role;
      two_factor: boolean;
      last_login_at: Date | null;
      disabled_at: Date | null;
    }[]
  >`
    SELECT id, email, role, totp_enabled_at IS NOT NULL AS two_factor, last_login_at, disabled_at
    FROM stilus.editors ORDER BY role DESC, email`;
  return rows.map((row) => ({
    id: row.id,
    email: row.email,
    role: row.role,
    twoFactor: row.two_factor,
    lastLoginAt: row.last_login_at,
    disabledAt: row.disabled_at,
  }));
}

/**
 * Gives the editor a new temporary password, ends their sessions and unlocks them. With
 * `twoFactor` the authenticator and recovery codes are removed too (enrolled again at next login).
 */
export async function resetEditorAccess(
  sql: Sql,
  input: { email: string; twoFactor?: boolean; byEditorId?: string | null },
  { passwordCost = DEFAULT_PASSWORD_COST }: { passwordCost?: number } = {},
): Promise<{ temporaryPassword: string }> {
  const email = normalizeEmail(input.email);
  const temporaryPassword = generateTemporaryPassword();
  const hash = await hashPassword(temporaryPassword, passwordCost);
  return sql.begin(async (tx) => {
    const [row] = await tx<{ id: string }[]>`
      UPDATE stilus.editors SET
        password_hash = ${hash},
        must_change_password = true,
        password_changed_at = now()
      WHERE lower(email) = ${email}
      RETURNING id`;
    if (!row) throw new EditorNotFoundError(email);
    if (input.twoFactor) {
      await tx`
        UPDATE stilus.editors
        SET totp_secret = NULL, totp_enabled_at = NULL, totp_last_step = NULL,
          pending_totp_secret = NULL, pending_totp_expires_at = NULL
        WHERE id = ${row.id}`;
      await tx`DELETE FROM stilus.recovery_codes WHERE editor_id = ${row.id}`;
    }
    await tx`DELETE FROM stilus.sessions WHERE editor_id = ${row.id}`;
    await tx`DELETE FROM stilus.login_challenges WHERE editor_id = ${row.id}`;
    await clearThrottle(tx, emailKey(email));
    await logActivity(tx, {
      editorId: input.byEditorId ?? null,
      action: "editor.reset",
      detail: { email, twoFactor: Boolean(input.twoFactor) },
    });
    return { temporaryPassword };
  });
}
