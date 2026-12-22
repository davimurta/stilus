import type { Queryable, Sql } from "../client.js";
import { logActivity } from "./activity.js";
import {
  DEFAULT_PASSWORD_COST,
  burnPasswordCheck,
  hashPassword,
  randomToken,
  sha256,
  verifyPassword,
  type SecretBox,
} from "./crypto.js";
import { normalizeEmail, type Role } from "./editors.js";
import { checkPasswordPolicy, type PasswordProblem } from "./password-policy.js";
import { generateRecoveryCodes, hashRecoveryCode, looksLikeRecoveryCode } from "./recovery.js";
import {
  EMAIL_LIMIT,
  IP_LIMIT,
  clearThrottle,
  emailKey,
  ipKey,
  isLocked,
  recordFailure,
} from "./throttle.js";
import { generateTotpSecret, otpauthUri, verifyTotp } from "./totp.js";

export const CHALLENGE_TTL_SECONDS = 5 * 60;
export const MAX_CHALLENGE_ATTEMPTS = 5;
export const SESSION_IDLE_SECONDS = 2 * 60 * 60;
export const SESSION_MAX_SECONDS = 24 * 60 * 60;
/** last_seen_at is written at most this often, not on every request. */
const SEEN_RESOLUTION_SECONDS = 60;

export type RequestContext = { ip: string | null; userAgent: string | null };

export type AuthOptions = {
  secretBox: SecretBox;
  now?: () => Date;
  passwordCost?: number;
};

const addSeconds = (date: Date, seconds: number) => new Date(date.getTime() + seconds * 1000);

async function recordLoginFailure(sql: Queryable, email: string, ctx: RequestContext, now: Date) {
  await recordFailure(sql, emailKey(email), EMAIL_LIMIT, now);
  if (ctx.ip) await recordFailure(sql, ipKey(ctx.ip), IP_LIMIT, now);
}

async function blocked(sql: Queryable, email: string, ctx: RequestContext, now: Date) {
  if (await isLocked(sql, emailKey(email), now)) return true;
  return ctx.ip ? isLocked(sql, ipKey(ctx.ip), now) : false;
}

export type StartLoginResult =
  | { ok: false; error: "invalid_credentials" | "too_many_attempts" }
  | {
      ok: true;
      challengeToken: string;
      step: "enroll" | "verify";
      mustChangePassword: boolean;
    };

/**
 * Step 1: email and password. A correct password only opens a short challenge; a session needs
 * the second factor. Unknown emails, disabled editors and wrong passwords answer the same, take
 * the same time and count towards the same locks.
 */
export async function startLogin(
  sql: Sql,
  input: { email: string; password: string },
  ctx: RequestContext,
  { now: clock = () => new Date(), passwordCost = DEFAULT_PASSWORD_COST }: AuthOptions,
): Promise<StartLoginResult> {
  const now = clock();
  const email = normalizeEmail(input.email);
  await sql`DELETE FROM stilus.login_challenges WHERE expires_at <= ${now}`;
  await sql`DELETE FROM stilus.sessions WHERE expires_at <= ${now}`;

  if (await blocked(sql, email, ctx, now)) {
    await burnPasswordCheck(input.password, passwordCost);
    await logActivity(sql, { action: "login.blocked", detail: { email }, ...ctx });
    return { ok: false, error: "too_many_attempts" };
  }

  const [editor] = await sql<
    { id: string; password_hash: string; must_change_password: boolean; enrolled: boolean }[]
  >`
    SELECT id, password_hash, must_change_password, totp_enabled_at IS NOT NULL AS enrolled
    FROM stilus.editors WHERE lower(email) = ${email} AND disabled_at IS NULL`;

  const valid = editor
    ? await verifyPassword(input.password, editor.password_hash)
    : (await burnPasswordCheck(input.password, passwordCost), false);

  if (!editor || !valid) {
    await recordLoginFailure(sql, email, ctx, now);
    await logActivity(sql, {
      editorId: editor?.id ?? null,
      action: "login.failed",
      detail: { email, step: "password" },
      ...ctx,
    });
    return { ok: false, error: "invalid_credentials" };
  }

  // The email lock is NOT cleared here: only a full login does, so re-entering a known password
  // never buys more second-factor guesses.
  const challengeToken = randomToken();
  await sql`
    INSERT INTO stilus.login_challenges (token_hash, editor_id, expires_at)
    VALUES (${sha256(challengeToken)}, ${editor.id}, ${addSeconds(now, CHALLENGE_TTL_SECONDS)})`;
  await logActivity(sql, { editorId: editor.id, action: "login.password_ok", ...ctx });
  return {
    ok: true,
    challengeToken,
    step: editor.enrolled ? "verify" : "enroll",
    mustChangePassword: editor.must_change_password,
  };
}

type ChallengeRow = {
  editor_id: string;
  attempts: number;
  pending_totp_secret: string | null;
  email: string;
  role: Role;
  must_change_password: boolean;
  totp_secret: string | null;
  totp_enabled_at: Date | null;
  totp_last_step: string | null;
};

async function findChallenge(sql: Queryable, token: string, now: Date, lock: boolean) {
  const rows = lock
    ? await sql<ChallengeRow[]>`
        SELECT c.editor_id, c.attempts, c.pending_totp_secret, e.email, e.role,
               e.must_change_password, e.totp_secret, e.totp_enabled_at, e.totp_last_step
        FROM stilus.login_challenges c JOIN stilus.editors e ON e.id = c.editor_id
        WHERE c.token_hash = ${sha256(token)} AND c.expires_at > ${now} AND e.disabled_at IS NULL
        FOR UPDATE OF c, e`
    : await sql<ChallengeRow[]>`
        SELECT c.editor_id, c.attempts, c.pending_totp_secret, e.email, e.role,
               e.must_change_password, e.totp_secret, e.totp_enabled_at, e.totp_last_step
        FROM stilus.login_challenges c JOIN stilus.editors e ON e.id = c.editor_id
        WHERE c.token_hash = ${sha256(token)} AND c.expires_at > ${now} AND e.disabled_at IS NULL`;
  return rows[0];
}

export type EnrollmentResult =
  | { ok: false; error: "challenge_expired" | "already_enrolled" }
  | { ok: true; secret: string; uri: string; email: string };

/**
 * Step 2a (first login only): the authenticator key for the QR code. The same key is returned
 * for the whole challenge; it only becomes the editor's after a code from it is confirmed.
 */
export async function getEnrollment(
  sql: Sql,
  challengeToken: string,
  { issuer }: { issuer: string },
  { secretBox, now: clock = () => new Date() }: AuthOptions,
): Promise<EnrollmentResult> {
  const now = clock();
  return sql.begin(async (tx) => {
    const challenge = await findChallenge(tx, challengeToken, now, true);
    if (!challenge) return { ok: false, error: "challenge_expired" } as const;
    if (challenge.totp_enabled_at) return { ok: false, error: "already_enrolled" } as const;
    let secret: string;
    if (challenge.pending_totp_secret) {
      secret = secretBox.open(challenge.pending_totp_secret);
    } else {
      secret = generateTotpSecret();
      await tx`
        UPDATE stilus.login_challenges SET pending_totp_secret = ${secretBox.seal(secret)}
        WHERE token_hash = ${sha256(challengeToken)}`;
    }
    return {
      ok: true,
      secret,
      uri: otpauthUri(issuer, challenge.email, secret),
      email: challenge.email,
    } as const;
  });
}

export type CompleteLoginError =
  | "challenge_expired"
  | "too_many_attempts"
  | "enrollment_required"
  | "invalid_code"
  | "password_required"
  | PasswordProblem;

export type CompleteLoginResult =
  | { ok: false; error: CompleteLoginError }
  | {
      ok: true;
      sessionToken: string;
      expiresAt: Date;
      editor: { id: string; email: string; role: Role };
      method: "enroll" | "totp" | "recovery";
      /** Shown once, right after enrolling. */
      recoveryCodes: string[] | null;
      recoveryCodesLeft: number;
    };

/**
 * Step 2b: the second factor (and, when required, the new password). Wrong codes count towards
 * the email and IP locks; a challenge allows 5 tries. Success opens the session.
 */
export async function completeLogin(
  sql: Sql,
  input: { challengeToken: string; code: string; newPassword?: string | undefined },
  ctx: RequestContext,
  { secretBox, now: clock = () => new Date(), passwordCost = DEFAULT_PASSWORD_COST }: AuthOptions,
): Promise<CompleteLoginResult> {
  const now = clock();
  const tokenHash = sha256(input.challengeToken);
  return sql.begin(async (tx): Promise<CompleteLoginResult> => {
    const challenge = await findChallenge(tx, input.challengeToken, now, true);
    if (!challenge) return { ok: false, error: "challenge_expired" };
    const email = normalizeEmail(challenge.email);

    if (await blocked(tx, email, ctx, now)) {
      await tx`DELETE FROM stilus.login_challenges WHERE token_hash = ${tokenHash}`;
      return { ok: false, error: "too_many_attempts" };
    }

    if (challenge.must_change_password) {
      if (!input.newPassword) return { ok: false, error: "password_required" };
      const problem = checkPasswordPolicy(input.newPassword, email);
      if (problem) return { ok: false, error: problem };
    }

    const enrolling = challenge.totp_enabled_at === null;
    if (enrolling && !challenge.pending_totp_secret) {
      return { ok: false, error: "enrollment_required" };
    }

    let step: number | null = null;
    let recoveryId: string | null = null;
    if (enrolling) {
      step = verifyTotp(secretBox.open(challenge.pending_totp_secret ?? ""), input.code, now, null);
    } else if (looksLikeRecoveryCode(input.code)) {
      const [code] = await tx<{ id: string }[]>`
        SELECT id FROM stilus.recovery_codes
        WHERE editor_id = ${challenge.editor_id} AND code_hash = ${hashRecoveryCode(input.code)}
          AND used_at IS NULL`;
      recoveryId = code?.id ?? null;
    } else if (challenge.totp_secret) {
      const lastStep = challenge.totp_last_step === null ? null : Number(challenge.totp_last_step);
      step = verifyTotp(secretBox.open(challenge.totp_secret), input.code, now, lastStep);
    }

    if (step === null && recoveryId === null) {
      if (challenge.attempts + 1 >= MAX_CHALLENGE_ATTEMPTS) {
        await tx`DELETE FROM stilus.login_challenges WHERE token_hash = ${tokenHash}`;
      } else {
        await tx`
          UPDATE stilus.login_challenges SET attempts = attempts + 1
          WHERE token_hash = ${tokenHash}`;
      }
      await recordLoginFailure(tx, email, ctx, now);
      await logActivity(tx, {
        editorId: challenge.editor_id,
        action: "login.failed",
        detail: { email, step: enrolling ? "enroll" : "code" },
        ...ctx,
      });
      return { ok: false, error: "invalid_code" };
    }

    let recoveryCodes: string[] | null = null;
    if (enrolling) {
      recoveryCodes = generateRecoveryCodes();
      await tx`
        UPDATE stilus.editors SET
          totp_secret = ${challenge.pending_totp_secret},
          totp_enabled_at = ${now},
          totp_last_step = ${step}
        WHERE id = ${challenge.editor_id}`;
      await tx`DELETE FROM stilus.recovery_codes WHERE editor_id = ${challenge.editor_id}`;
      for (const code of recoveryCodes) {
        await tx`
          INSERT INTO stilus.recovery_codes (editor_id, code_hash)
          VALUES (${challenge.editor_id}, ${hashRecoveryCode(code)})`;
      }
    } else if (step !== null) {
      await tx`UPDATE stilus.editors SET totp_last_step = ${step} WHERE id = ${challenge.editor_id}`;
    } else {
      await tx`UPDATE stilus.recovery_codes SET used_at = ${now} WHERE id = ${recoveryId}`;
    }

    if (challenge.must_change_password && input.newPassword) {
      const hash = await hashPassword(input.newPassword, passwordCost);
      await tx`
        UPDATE stilus.editors SET
          password_hash = ${hash}, must_change_password = false, password_changed_at = ${now}
        WHERE id = ${challenge.editor_id}`;
      await tx`DELETE FROM stilus.sessions WHERE editor_id = ${challenge.editor_id}`;
    }

    await tx`DELETE FROM stilus.login_challenges WHERE token_hash = ${tokenHash}`;
    await clearThrottle(tx, emailKey(email));

    const sessionToken = randomToken();
    const expiresAt = addSeconds(now, SESSION_MAX_SECONDS);
    await tx`
      INSERT INTO stilus.sessions (token_hash, editor_id, ip, user_agent, created_at, last_seen_at, expires_at)
      VALUES (${sha256(sessionToken)}, ${challenge.editor_id}, ${ctx.ip},
              ${ctx.userAgent?.slice(0, 400) ?? null}, ${now}, ${now}, ${expiresAt})`;
    await tx`UPDATE stilus.editors SET last_login_at = ${now} WHERE id = ${challenge.editor_id}`;
    const method = enrolling ? "enroll" : step !== null ? "totp" : "recovery";
    await logActivity(tx, {
      editorId: challenge.editor_id,
      action: "login.succeeded",
      detail: { method },
      ...ctx,
    });
    const [left] = await tx<{ count: number }[]>`
      SELECT count(*)::int AS count FROM stilus.recovery_codes
      WHERE editor_id = ${challenge.editor_id} AND used_at IS NULL`;
    return {
      ok: true,
      sessionToken,
      expiresAt,
      editor: { id: challenge.editor_id, email: challenge.email, role: challenge.role },
      method,
      recoveryCodes,
      recoveryCodesLeft: left?.count ?? 0,
    };
  });
}

export type SessionEditor = { id: string; email: string; role: Role; expiresAt: Date };

/**
 * The editor behind a session cookie, or null. Sessions end after 2 hours without use or 24
 * hours in total, and with the editor disabled.
 */
export async function validateSession(
  sql: Sql,
  token: string,
  { now: clock = () => new Date() }: Pick<AuthOptions, "now"> = {},
): Promise<SessionEditor | null> {
  if (!token) return null;
  const now = clock();
  const idleLimit = addSeconds(now, -SESSION_IDLE_SECONDS);
  const [row] = await sql<
    { id: string; email: string; role: Role; expires_at: Date; last_seen_at: Date }[]
  >`
    SELECT e.id, e.email, e.role, s.expires_at, s.last_seen_at
    FROM stilus.sessions s JOIN stilus.editors e ON e.id = s.editor_id
    WHERE s.token_hash = ${sha256(token)} AND s.expires_at > ${now}
      AND s.last_seen_at > ${idleLimit} AND e.disabled_at IS NULL`;
  if (!row) return null;
  if (row.last_seen_at.getTime() < now.getTime() - SEEN_RESOLUTION_SECONDS * 1000) {
    await sql`UPDATE stilus.sessions SET last_seen_at = ${now} WHERE token_hash = ${sha256(token)}`;
  }
  return { id: row.id, email: row.email, role: row.role, expiresAt: row.expires_at };
}

export async function endSession(sql: Sql, token: string, ctx: RequestContext): Promise<void> {
  if (!token) return;
  const [row] = await sql<{ editor_id: string }[]>`
    DELETE FROM stilus.sessions WHERE token_hash = ${sha256(token)} RETURNING editor_id`;
  if (row) await logActivity(sql, { editorId: row.editor_id, action: "logout", ...ctx });
}
