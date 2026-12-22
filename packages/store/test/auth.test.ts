import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  completeLogin,
  createEditor,
  createSecretBox,
  endSession,
  getEnrollment,
  migrate,
  resetEditorAccess,
  startLogin,
  totpCode,
  totpStep,
  validateSession,
  type AuthOptions,
} from "../src/index.js";
import { resetStilusSchema, testClient } from "./helpers.js";

const sql = testClient();
const FAST = 10;
const secretBox = createSecretBox("test-only-stilus-secret-0000000000000000");
let clock = new Date("2026-12-22T12:00:00Z");
const options: AuthOptions = { secretBox, now: () => clock, passwordCost: FAST };
const ctx = { ip: "203.0.113.7", userAgent: "vitest" };
const issuer = { issuer: "Stilus (site.test)" };

const advance = (seconds: number) => {
  clock = new Date(clock.getTime() + seconds * 1000);
};
const code = (secret: string) => totpCode(secret, totpStep(clock));

beforeEach(async () => {
  clock = new Date("2026-12-22T12:00:00Z");
  await resetStilusSchema(sql);
  await migrate(sql);
});
afterAll(async () => {
  await sql.end();
});

const PASSWORD = "uma senha bem comprida";

/** An editor that already finished the first login; returns the authenticator key. */
async function enrolledEditor(email = "ana@site.test") {
  await createEditor(sql, { email, role: "owner", password: PASSWORD }, { passwordCost: FAST });
  const start = await startLogin(sql, { email, password: PASSWORD }, ctx, options);
  if (!start.ok) throw new Error(start.error);
  const enrollment = await getEnrollment(sql, start.challengeToken, issuer, options);
  if (!enrollment.ok) throw new Error(enrollment.error);
  const done = await completeLogin(
    sql,
    { challengeToken: start.challengeToken, code: code(enrollment.secret) },
    ctx,
    options,
  );
  if (!done.ok) throw new Error(done.error);
  advance(31);
  return { secret: enrollment.secret, recoveryCodes: done.recoveryCodes ?? [], session: done };
}

async function login(
  email: string,
  password: string,
  secondFactor: string | ((s: string) => string),
  secret = "",
) {
  const start = await startLogin(sql, { email, password }, ctx, options);
  if (!start.ok) return start;
  const value = typeof secondFactor === "string" ? secondFactor : secondFactor(secret);
  return completeLogin(sql, { challengeToken: start.challengeToken, code: value }, ctx, options);
}

describe("first login", () => {
  it("requires a new password and two-factor enrollment before any session", async () => {
    const created = await createEditor(
      sql,
      { email: " Ana@Site.test ", role: "owner" },
      { passwordCost: FAST },
    );
    expect(created.email).toBe("ana@site.test");
    expect(created.temporaryPassword).toMatch(/^([a-z2-9]{5}-){3}[a-z2-9]{5}$/);

    const start = await startLogin(
      sql,
      { email: "ANA@site.test", password: created.temporaryPassword ?? "" },
      ctx,
      options,
    );
    expect(start).toMatchObject({ ok: true, step: "enroll", mustChangePassword: true });
    if (!start.ok) return;
    expect(await sql`SELECT 1 FROM stilus.sessions`).toHaveLength(0);

    // A code before enrolling, and no new password, are both refused.
    expect(
      await completeLogin(
        sql,
        { challengeToken: start.challengeToken, code: "123456" },
        ctx,
        options,
      ),
    ).toEqual({ ok: false, error: "password_required" });
    expect(
      await completeLogin(
        sql,
        { challengeToken: start.challengeToken, code: "123456", newPassword: "curta" },
        ctx,
        options,
      ),
    ).toEqual({ ok: false, error: "too_short" });
    expect(
      await completeLogin(
        sql,
        { challengeToken: start.challengeToken, code: "123456", newPassword: PASSWORD },
        ctx,
        options,
      ),
    ).toEqual({ ok: false, error: "enrollment_required" });

    const enrollment = await getEnrollment(sql, start.challengeToken, issuer, options);
    expect(enrollment).toMatchObject({ ok: true, email: "ana@site.test" });
    if (!enrollment.ok) return;
    expect(enrollment.uri).toContain(`secret=${enrollment.secret}`);
    // Same key for the whole challenge.
    expect(await getEnrollment(sql, start.challengeToken, issuer, options)).toEqual(enrollment);

    const done = await completeLogin(
      sql,
      {
        challengeToken: start.challengeToken,
        code: code(enrollment.secret),
        newPassword: PASSWORD,
      },
      ctx,
      options,
    );
    expect(done).toMatchObject({ ok: true, method: "enroll", recoveryCodesLeft: 10 });
    if (!done.ok) return;
    expect(done.recoveryCodes).toHaveLength(10);
    expect(await validateSession(sql, done.sessionToken, options)).toMatchObject({
      email: "ana@site.test",
      role: "owner",
    });

    // Secrets at rest: no plain TOTP key, no plain tokens, no plain recovery codes.
    const [editor] = await sql`SELECT totp_secret, must_change_password FROM stilus.editors`;
    expect(editor?.totp_secret).not.toContain(enrollment.secret);
    expect(editor?.must_change_password).toBe(false);
    const dump = JSON.stringify(
      await sql`
      SELECT (SELECT json_agg(s) FROM stilus.sessions s) AS s,
             (SELECT json_agg(r) FROM stilus.recovery_codes r) AS r,
             (SELECT json_agg(a) FROM stilus.activity a) AS a`,
    );
    expect(dump).not.toContain(done.sessionToken);
    expect(dump).not.toContain(enrollment.secret);
    expect(dump).not.toContain(PASSWORD);
    for (const recovery of done.recoveryCodes ?? []) expect(dump).not.toContain(recovery);
  });

  it("does not enroll with a code from another key", async () => {
    await createEditor(
      sql,
      { email: "ana@site.test", role: "owner", password: PASSWORD },
      { passwordCost: FAST },
    );
    const start = await startLogin(
      sql,
      { email: "ana@site.test", password: PASSWORD },
      ctx,
      options,
    );
    if (!start.ok) throw new Error();
    await getEnrollment(sql, start.challengeToken, issuer, options);
    const result = await completeLogin(
      sql,
      { challengeToken: start.challengeToken, code: totpCode("JBSWY3DPEHPK3PXP", totpStep(clock)) },
      ctx,
      options,
    );
    expect(result).toEqual({ ok: false, error: "invalid_code" });
    const [editor] = await sql`SELECT totp_enabled_at FROM stilus.editors`;
    expect(editor?.totp_enabled_at).toBeNull();
  });
});

describe("later logins", () => {
  it("asks for the code and opens a session", async () => {
    const { secret } = await enrolledEditor();
    const start = await startLogin(
      sql,
      { email: "ana@site.test", password: PASSWORD },
      ctx,
      options,
    );
    expect(start).toMatchObject({ ok: true, step: "verify", mustChangePassword: false });
    if (!start.ok) return;
    expect(await getEnrollment(sql, start.challengeToken, issuer, options)).toEqual({
      ok: false,
      error: "already_enrolled",
    });
    const done = await completeLogin(
      sql,
      { challengeToken: start.challengeToken, code: code(secret) },
      ctx,
      options,
    );
    expect(done).toMatchObject({ ok: true, method: "totp", recoveryCodes: null });
  });

  it("never accepts the same code twice", async () => {
    const { secret } = await enrolledEditor();
    const used = code(secret);
    expect(await login("ana@site.test", PASSWORD, used)).toMatchObject({ ok: true });
    expect(await login("ana@site.test", PASSWORD, used)).toEqual({
      ok: false,
      error: "invalid_code",
    });
  });

  it("accepts each recovery code once", async () => {
    const { recoveryCodes } = await enrolledEditor();
    const first = recoveryCodes[0] ?? "";
    expect(await login("ana@site.test", PASSWORD, first.toUpperCase())).toMatchObject({
      ok: true,
      method: "recovery",
      recoveryCodesLeft: 9,
    });
    expect(await login("ana@site.test", PASSWORD, first)).toEqual({
      ok: false,
      error: "invalid_code",
    });
  });

  it("refuses a challenge after 5 minutes", async () => {
    const { secret } = await enrolledEditor();
    const start = await startLogin(
      sql,
      { email: "ana@site.test", password: PASSWORD },
      ctx,
      options,
    );
    if (!start.ok) throw new Error();
    advance(5 * 60 + 1);
    expect(
      await completeLogin(
        sql,
        { challengeToken: start.challengeToken, code: code(secret) },
        ctx,
        options,
      ),
    ).toEqual({ ok: false, error: "challenge_expired" });
  });

  it("refuses disabled editors like unknown ones", async () => {
    await enrolledEditor();
    await sql`UPDATE stilus.editors SET disabled_at = now()`;
    expect(
      await startLogin(sql, { email: "ana@site.test", password: PASSWORD }, ctx, options),
    ).toEqual({
      ok: false,
      error: "invalid_credentials",
    });
  });
});

describe("attacks", () => {
  it("answers the same for an unknown email and a wrong password", async () => {
    await enrolledEditor();
    const unknown = await startLogin(
      sql,
      { email: "x@site.test", password: PASSWORD },
      ctx,
      options,
    );
    const wrong = await startLogin(
      sql,
      { email: "ana@site.test", password: "errada errada" },
      ctx,
      options,
    );
    expect(unknown).toEqual({ ok: false, error: "invalid_credentials" });
    expect(wrong).toEqual(unknown);
  });

  it("locks an email after 5 failures, even with the right password, and doubles the lock", async () => {
    const { secret } = await enrolledEditor();
    for (let i = 0; i < 5; i += 1) {
      expect(await login("ana@site.test", "errada errada", "")).toEqual({
        ok: false,
        error: "invalid_credentials",
      });
    }
    expect(await login("ana@site.test", PASSWORD, code, secret)).toEqual({
      ok: false,
      error: "too_many_attempts",
    });
    advance(15 * 60 + 1);
    for (let i = 0; i < 5; i += 1) await login("ana@site.test", "errada errada", "");
    advance(15 * 60 + 1);
    expect(await login("ana@site.test", PASSWORD, code, secret)).toEqual({
      ok: false,
      error: "too_many_attempts",
    });
    advance(15 * 60);
    expect(await login("ana@site.test", PASSWORD, code, secret)).toMatchObject({ ok: true });
  });

  it("locks unknown emails the same way, so a lock reveals nothing", async () => {
    for (let i = 0; i < 5; i += 1) await login("ghost@site.test", "qualquer coisa", "");
    expect(await login("ghost@site.test", "qualquer coisa", "")).toEqual({
      ok: false,
      error: "too_many_attempts",
    });
  });

  it("allows only 5 code guesses, and the right password does not buy more", async () => {
    const { secret } = await enrolledEditor();
    const start = await startLogin(
      sql,
      { email: "ana@site.test", password: PASSWORD },
      ctx,
      options,
    );
    if (!start.ok) throw new Error();
    for (let i = 0; i < 4; i += 1) {
      expect(
        await completeLogin(
          sql,
          { challengeToken: start.challengeToken, code: "000000" },
          ctx,
          options,
        ),
      ).toEqual({ ok: false, error: "invalid_code" });
    }
    // The 5th failure ends the challenge and locks the email.
    await completeLogin(
      sql,
      { challengeToken: start.challengeToken, code: "000000" },
      ctx,
      options,
    );
    expect(
      await completeLogin(
        sql,
        { challengeToken: start.challengeToken, code: code(secret) },
        ctx,
        options,
      ),
    ).toEqual({ ok: false, error: "challenge_expired" });
    expect(
      await startLogin(sql, { email: "ana@site.test", password: PASSWORD }, ctx, options),
    ).toEqual({
      ok: false,
      error: "too_many_attempts",
    });
  });

  it("blocks an IP after 30 failures across emails", async () => {
    await enrolledEditor();
    for (let i = 0; i < 30; i += 1) {
      await startLogin(
        sql,
        { email: `user${i}@site.test`, password: "qualquer coisa" },
        ctx,
        options,
      );
    }
    expect(
      await startLogin(sql, { email: "ana@site.test", password: PASSWORD }, ctx, options),
    ).toEqual({
      ok: false,
      error: "too_many_attempts",
    });
    const other = { ...ctx, ip: "198.51.100.1" };
    expect(
      await startLogin(sql, { email: "ana@site.test", password: PASSWORD }, other, options),
    ).toMatchObject({
      ok: true,
    });
  });

  it("logs failures without the password", async () => {
    await login("ana@site.test", "segredo-que-nao-pode-vazar", "");
    const rows = await sql`SELECT action, detail, ip FROM stilus.activity`;
    expect(rows).toEqual([
      { action: "login.failed", detail: { email: "ana@site.test", step: "password" }, ip: ctx.ip },
    ]);
  });
});

describe("sessions", () => {
  it("end after 2 hours idle", async () => {
    const { session } = await enrolledEditor();
    advance(2 * 60 * 60 - 60);
    expect(await validateSession(sql, session.sessionToken, options)).not.toBeNull();
    advance(2 * 60 * 60 - 60);
    expect(await validateSession(sql, session.sessionToken, options)).not.toBeNull();
    advance(2 * 60 * 60 + 1);
    expect(await validateSession(sql, session.sessionToken, options)).toBeNull();
  });

  it("end after 24 hours even when used", async () => {
    const { session } = await enrolledEditor();
    for (let hour = 0; hour < 23; hour += 1) {
      advance(60 * 60);
      expect(await validateSession(sql, session.sessionToken, options)).not.toBeNull();
    }
    advance(60 * 60);
    expect(await validateSession(sql, session.sessionToken, options)).toBeNull();
  });

  it("end on logout, on reset and when the editor is disabled", async () => {
    const { secret, session } = await enrolledEditor();
    await endSession(sql, session.sessionToken, ctx);
    expect(await validateSession(sql, session.sessionToken, options)).toBeNull();

    const again = await login("ana@site.test", PASSWORD, code, secret);
    if (!again.ok) throw new Error(again.error);
    await sql`UPDATE stilus.editors SET disabled_at = now()`;
    expect(await validateSession(sql, again.sessionToken, options)).toBeNull();
    await sql`UPDATE stilus.editors SET disabled_at = NULL`;
    expect(await validateSession(sql, again.sessionToken, options)).not.toBeNull();

    await resetEditorAccess(sql, { email: "ana@site.test" }, { passwordCost: FAST });
    expect(await validateSession(sql, again.sessionToken, options)).toBeNull();
  });

  it("refuse junk tokens", async () => {
    await enrolledEditor();
    expect(await validateSession(sql, "", options)).toBeNull();
    expect(await validateSession(sql, "not-a-real-token", options)).toBeNull();
  });
});

describe("resetEditorAccess", () => {
  it("gives a temporary password and keeps two factors", async () => {
    const { secret } = await enrolledEditor();
    const { temporaryPassword } = await resetEditorAccess(
      sql,
      { email: "ANA@site.test" },
      { passwordCost: FAST },
    );
    expect(
      await startLogin(sql, { email: "ana@site.test", password: PASSWORD }, ctx, options),
    ).toEqual({
      ok: false,
      error: "invalid_credentials",
    });
    const start = await startLogin(
      sql,
      { email: "ana@site.test", password: temporaryPassword },
      ctx,
      options,
    );
    expect(start).toMatchObject({ ok: true, step: "verify", mustChangePassword: true });
    if (!start.ok) return;
    expect(
      await completeLogin(
        sql,
        {
          challengeToken: start.challengeToken,
          code: code(secret),
          newPassword: "outra senha bem longa",
        },
        ctx,
        options,
      ),
    ).toMatchObject({ ok: true });
  });

  it("removes two factors and unlocks when asked", async () => {
    await enrolledEditor();
    for (let i = 0; i < 5; i += 1) await login("ana@site.test", "errada errada", "");
    const { temporaryPassword } = await resetEditorAccess(
      sql,
      { email: "ana@site.test", twoFactor: true },
      { passwordCost: FAST },
    );
    expect(await sql`SELECT 1 FROM stilus.recovery_codes`).toHaveLength(0);
    expect(
      await startLogin(sql, { email: "ana@site.test", password: temporaryPassword }, ctx, options),
    ).toMatchObject({
      ok: true,
      step: "enroll",
    });
  });

  it("refuses an unknown email", async () => {
    await expect(
      resetEditorAccess(sql, { email: "x@site.test" }, { passwordCost: FAST }),
    ).rejects.toThrow(/No editor/);
  });
});

describe("createEditor", () => {
  it("refuses duplicates, bad emails and weak given passwords", async () => {
    await createEditor(sql, { email: "ana@site.test", role: "owner" }, { passwordCost: FAST });
    await expect(
      createEditor(sql, { email: "ANA@site.test", role: "editor" }, { passwordCost: FAST }),
    ).rejects.toThrow(/already exists/);
    await expect(
      createEditor(sql, { email: "nope", role: "editor" }, { passwordCost: FAST }),
    ).rejects.toThrow(/Invalid email/);
    await expect(
      createEditor(
        sql,
        { email: "b@site.test", role: "editor", password: "curta" },
        { passwordCost: FAST },
      ),
    ).rejects.toThrow(/too_short/);
  });
});
