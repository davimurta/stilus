import type { Sql } from "../client.js";
import { logActivity } from "./activity.js";
import { sha256, type SecretBox } from "./crypto.js";
import { normalizeEmail } from "./editors.js";
import type { RequestContext } from "./login.js";
import { generateRecoveryCodes, hashRecoveryCode } from "./recovery.js";
import { EMAIL_LIMIT, emailKey, isLocked, recordFailure } from "./throttle.js";
import { generateTotpSecret, otpauthUri, verifyTotp } from "./totp.js";

/** How long a new authenticator key waits for its first code. */
export const AUTHENTICATOR_CHANGE_TTL_SECONDS = 10 * 60;

type Options = { secretBox: SecretBox; now?: () => Date };

/**
 * Starts replacing the editor's own authenticator (a lost or new phone). The caller has already
 * confirmed the password. The old authenticator keeps working until a code from the new one is
 * confirmed, so an abandoned change locks nobody out.
 */
export async function startAuthenticatorChange(
  sql: Sql,
  editorId: string,
  { issuer }: { issuer: string },
  { secretBox, now: clock = () => new Date() }: Options,
): Promise<{ ok: true; secret: string; uri: string } | { ok: false; error: "not_found" }> {
  const now = clock();
  const secret = generateTotpSecret();
  const [row] = await sql<{ email: string }[]>`
    UPDATE stilus.editors SET
      pending_totp_secret = ${secretBox.seal(secret)},
      pending_totp_expires_at = ${new Date(now.getTime() + AUTHENTICATOR_CHANGE_TTL_SECONDS * 1000)}
    WHERE id = ${editorId} AND disabled_at IS NULL
    RETURNING email`;
  if (!row) return { ok: false, error: "not_found" };
  return { ok: true, secret, uri: otpauthUri(issuer, row.email, secret) };
}

export type AuthenticatorChangeError =
  "not_started" | "expired" | "invalid_code" | "too_many_attempts";

/**
 * Confirms the new authenticator with a code from it. On success the new key replaces the old
 * one, the recovery codes are replaced (returned once) and every other session ends. Wrong codes
 * count towards the email lock; the lock ends every session, like a wrong password confirmation.
 */
export async function confirmAuthenticatorChange(
  sql: Sql,
  input: { editorId: string; code: string; sessionToken: string },
  ctx: RequestContext,
  { secretBox, now: clock = () => new Date() }: Options,
): Promise<{ ok: true; recoveryCodes: string[] } | { ok: false; error: AuthenticatorChangeError }> {
  const now = clock();
  return sql.begin(async (tx) => {
    const [editor] = await tx<
      { email: string; pending_totp_secret: string | null; pending_totp_expires_at: Date | null }[]
    >`
      SELECT email, pending_totp_secret, pending_totp_expires_at FROM stilus.editors
      WHERE id = ${input.editorId} AND disabled_at IS NULL FOR UPDATE`;
    if (!editor?.pending_totp_secret || !editor.pending_totp_expires_at) {
      return { ok: false, error: "not_started" } as const;
    }
    const clearPending = () => tx`
      UPDATE stilus.editors SET pending_totp_secret = NULL, pending_totp_expires_at = NULL
      WHERE id = ${input.editorId}`;
    if (editor.pending_totp_expires_at <= now) {
      await clearPending();
      return { ok: false, error: "expired" } as const;
    }
    const key = emailKey(normalizeEmail(editor.email));
    if (await isLocked(tx, key, now)) return { ok: false, error: "too_many_attempts" } as const;

    const step = verifyTotp(secretBox.open(editor.pending_totp_secret), input.code, now, null);
    if (step === null) {
      const locked = await recordFailure(tx, key, EMAIL_LIMIT, now);
      await logActivity(tx, {
        editorId: input.editorId,
        action: "two_factor.confirm_failed",
        ...ctx,
      });
      if (locked) {
        await clearPending();
        await tx`DELETE FROM stilus.sessions WHERE editor_id = ${input.editorId}`;
        return { ok: false, error: "too_many_attempts" } as const;
      }
      return { ok: false, error: "invalid_code" } as const;
    }

    await tx`
      UPDATE stilus.editors SET
        totp_secret = pending_totp_secret, totp_enabled_at = ${now}, totp_last_step = ${step},
        pending_totp_secret = NULL, pending_totp_expires_at = NULL
      WHERE id = ${input.editorId}`;
    const recoveryCodes = generateRecoveryCodes();
    await tx`DELETE FROM stilus.recovery_codes WHERE editor_id = ${input.editorId}`;
    for (const code of recoveryCodes) {
      await tx`
        INSERT INTO stilus.recovery_codes (editor_id, code_hash)
        VALUES (${input.editorId}, ${hashRecoveryCode(code)})`;
    }
    await tx`
      DELETE FROM stilus.sessions
      WHERE editor_id = ${input.editorId} AND token_hash <> ${sha256(input.sessionToken)}`;
    await logActivity(tx, { editorId: input.editorId, action: "two_factor.changed", ...ctx });
    return { ok: true, recoveryCodes } as const;
  });
}
