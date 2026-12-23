import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  completeLogin,
  confirmAuthenticatorChange,
  createEditor,
  createSecretBox,
  getAccount,
  getEnrollment,
  migrate,
  resetEditorAccess,
  startAuthenticatorChange,
  startLogin,
  totpCode,
  totpStep,
  validateSession,
  type AuthOptions,
} from "../src/index.js";
import { resetStilusSchema, testClient } from "./helpers.js";

const sql = testClient();
const PASSWORD = "uma senha bem comprida";
const ctx = { ip: "203.0.113.1", userAgent: "vitest" };
const auth: AuthOptions = { secretBox: createSecretBox("x".repeat(32)), passwordCost: 10 };
const T0 = new Date("2026-12-22T12:00:00Z");
const at = (seconds: number) => () => new Date(T0.getTime() + seconds * 1000);

let owner = "";
let oldSecret = "";
let session = "";

beforeEach(async () => {
  await resetStilusSchema(sql);
  await migrate(sql);
  owner = (
    await createEditor(
      sql,
      { email: "dona@site.test", role: "owner", password: PASSWORD },
      { passwordCost: 10 },
    )
  ).id;
  const start = await startLogin(sql, { email: "dona@site.test", password: PASSWORD }, ctx, {
    ...auth,
    now: at(0),
  });
  if (!start.ok) throw new Error(start.error);
  const enrollment = await getEnrollment(
    sql,
    start.challengeToken,
    { issuer: "t" },
    {
      ...auth,
      now: at(0),
    },
  );
  if (!enrollment.ok) throw new Error(enrollment.error);
  oldSecret = enrollment.secret;
  const done = await completeLogin(
    sql,
    { challengeToken: start.challengeToken, code: totpCode(oldSecret, totpStep(T0)) },
    ctx,
    { ...auth, now: at(0) },
  );
  if (!done.ok) throw new Error(done.error);
  session = done.sessionToken;
});
afterAll(async () => {
  await sql.end();
});

/** A full login with a code from `secret`, at `seconds` after T0. */
async function loginWith(secret: string, seconds: number) {
  const now = at(seconds);
  const start = await startLogin(sql, { email: "dona@site.test", password: PASSWORD }, ctx, {
    ...auth,
    now,
  });
  if (!start.ok) return start;
  return completeLogin(
    sql,
    { challengeToken: start.challengeToken, code: totpCode(secret, totpStep(now())) },
    ctx,
    { ...auth, now },
  );
}

describe("changing the authenticator", () => {
  it("swaps the key only after a code from the new one, with new recovery codes", async () => {
    const started = await startAuthenticatorChange(
      sql,
      owner,
      { issuer: "t" },
      {
        ...auth,
        now: at(60),
      },
    );
    if (!started.ok) throw new Error(started.error);
    expect(started.secret).not.toBe(oldSecret);
    expect(started.uri).toContain("dona%40site.test");

    // Until confirmed, the old authenticator still works.
    expect(await loginWith(oldSecret, 90)).toMatchObject({ ok: true });

    expect(
      await confirmAuthenticatorChange(
        sql,
        { editorId: owner, code: totpCode(oldSecret, totpStep(at(120)())), sessionToken: session },
        ctx,
        { ...auth, now: at(120) },
      ),
    ).toEqual({ ok: false, error: "invalid_code" });

    const confirmed = await confirmAuthenticatorChange(
      sql,
      {
        editorId: owner,
        code: totpCode(started.secret, totpStep(at(150)())),
        sessionToken: session,
      },
      ctx,
      { ...auth, now: at(150) },
    );
    if (!confirmed.ok) throw new Error(confirmed.error);
    expect(confirmed.recoveryCodes).toHaveLength(10);

    expect(await validateSession(sql, session, { now: at(160) })).not.toBeNull();
    const [others] = await sql<{ count: number }[]>`
      SELECT count(*)::int AS count FROM stilus.sessions WHERE editor_id = ${owner}`;
    expect(others?.count).toBe(1);

    expect(await loginWith(oldSecret, 240)).toEqual({ ok: false, error: "invalid_code" });
    expect(await loginWith(started.secret, 300)).toMatchObject({ ok: true });
    expect(await getAccount(sql, owner)).toMatchObject({ recoveryCodesLeft: 10 });
    const [row] = await sql<{ pending: string | null }[]>`
      SELECT pending_totp_secret AS pending FROM stilus.editors WHERE id = ${owner}`;
    expect(row?.pending).toBeNull();
    const actions = await sql<{ action: string }[]>`
      SELECT action FROM stilus.activity WHERE action LIKE 'two_factor.%' ORDER BY id`;
    expect(actions.map((a) => a.action)).toEqual([
      "two_factor.confirm_failed",
      "two_factor.changed",
    ]);
  });

  it("refuses a confirmation that was never started or expired", async () => {
    expect(
      await confirmAuthenticatorChange(
        sql,
        { editorId: owner, code: "123456", sessionToken: session },
        ctx,
        { ...auth, now: at(10) },
      ),
    ).toEqual({ ok: false, error: "not_started" });
    const started = await startAuthenticatorChange(
      sql,
      owner,
      { issuer: "t" },
      {
        ...auth,
        now: at(10),
      },
    );
    if (!started.ok) throw new Error(started.error);
    const late = at(10 + 10 * 60 + 1);
    expect(
      await confirmAuthenticatorChange(
        sql,
        {
          editorId: owner,
          code: totpCode(started.secret, totpStep(late())),
          sessionToken: session,
        },
        ctx,
        { ...auth, now: late },
      ),
    ).toEqual({ ok: false, error: "expired" });
  });

  it("locks and ends every session after 5 wrong codes", async () => {
    const started = await startAuthenticatorChange(
      sql,
      owner,
      { issuer: "t" },
      {
        ...auth,
        now: at(10),
      },
    );
    if (!started.ok) throw new Error(started.error);
    const results = [];
    for (let i = 0; i < 5; i += 1) {
      results.push(
        await confirmAuthenticatorChange(
          sql,
          { editorId: owner, code: "000000", sessionToken: session },
          ctx,
          { ...auth, now: at(20) },
        ),
      );
    }
    expect(results.at(-2)).toEqual({ ok: false, error: "invalid_code" });
    expect(results.at(-1)).toEqual({ ok: false, error: "too_many_attempts" });
    expect(await validateSession(sql, session, { now: at(30) })).toBeNull();
  });

  it("is cleared when the owner resets the two factors", async () => {
    await startAuthenticatorChange(sql, owner, { issuer: "t" }, { ...auth, now: at(10) });
    await resetEditorAccess(
      sql,
      { email: "dona@site.test", twoFactor: true },
      { passwordCost: 10 },
    );
    const [row] = await sql<{ pending: string | null }[]>`
      SELECT pending_totp_secret AS pending FROM stilus.editors WHERE id = ${owner}`;
    expect(row?.pending).toBeNull();
  });
});
