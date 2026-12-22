import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  changePassword,
  completeLogin,
  confirmPassword,
  createEditor,
  createSecretBox,
  getAccount,
  getEnrollment,
  inviteEditor,
  listManagedEditors,
  listTexts,
  migrate,
  readTextValues,
  recentActivity,
  regenerateRecoveryCodes,
  resetOtherEditor,
  restoreVersion,
  saveText,
  setEditorDisabled,
  startLogin,
  syncTexts,
  textHistory,
  totpCode,
  totpStep,
  undoText,
  unlockEditor,
  validateSession,
  type AuthOptions,
} from "../src/index.js";
import { resetStilusSchema, testClient } from "./helpers.js";

const sql = testClient();
const FAST = { passwordCost: 10 };
const PASSWORD = "uma senha bem comprida";
const ctx = { ip: "203.0.113.1", userAgent: "vitest" };
const auth: AuthOptions = { secretBox: createSecretBox("x".repeat(32)), passwordCost: 10 };

let owner = "";
let editor = "";

beforeEach(async () => {
  await resetStilusSchema(sql);
  await migrate(sql);
  owner = (
    await createEditor(sql, { email: "dona@site.test", role: "owner", password: PASSWORD }, FAST)
  ).id;
  editor = (
    await createEditor(sql, { email: "bia@site.test", role: "editor", password: PASSWORD }, FAST)
  ).id;
  await syncTexts(sql, [
    { key: "home.title", defaultValue: "Padrão", maxLength: 40, description: "Título" },
    { key: "about.lead", defaultValue: "Sobre", kind: "multiline" },
    { key: "home.gone", defaultValue: "x" },
  ]);
  await syncTexts(sql, [
    { key: "home.title", defaultValue: "Padrão", maxLength: 40, description: "Título" },
    { key: "about.lead", defaultValue: "Sobre", kind: "multiline" },
  ]);
});
afterAll(async () => {
  await sql.end();
});

/** Logs in through both factors; returns the session token. */
async function login(email: string, password = PASSWORD) {
  const start = await startLogin(sql, { email, password }, ctx, auth);
  if (!start.ok) throw new Error(start.error);
  const enrollment = await getEnrollment(sql, start.challengeToken, { issuer: "t" }, auth);
  if (!enrollment.ok) throw new Error(enrollment.error);
  const done = await completeLogin(
    sql,
    {
      challengeToken: start.challengeToken,
      code: totpCode(enrollment.secret, totpStep(new Date())),
    },
    ctx,
    auth,
  );
  if (!done.ok) throw new Error(done.error);
  return done.sessionToken;
}

describe("texts in the menu", () => {
  it("lists what the site shows, by page, without orphans", async () => {
    await saveText(sql, { key: "home.title", value: "Editado", editorId: editor });
    const texts = await listTexts(sql);
    expect(texts.map((text) => [text.page, text.key, text.value, text.edited])).toEqual([
      ["about", "about.lead", "Sobre", false],
      ["home", "home.title", "Editado", true],
    ]);
    expect(texts[1]).toMatchObject({
      description: "Título",
      maxLength: 40,
      defaultValue: "Padrão",
    });
  });

  it("shows the history with authors and restores an old version as a new edit", async () => {
    await saveText(sql, { key: "home.title", value: "Um", editorId: editor });
    await saveText(sql, { key: "home.title", value: "Dois", editorId: owner });
    const history = await textHistory(sql, "home.title");
    expect(history.map((v) => [v.value, v.isDefault, v.email])).toEqual([
      ["Dois", false, "dona@site.test"],
      ["Um", false, "bia@site.test"],
      ["Padrão", true, null],
    ]);

    const um = history[1]?.id ?? "";
    expect(
      await restoreVersion(sql, { key: "home.title", versionId: um, editorId: owner }),
    ).toMatchObject({
      ok: true,
      value: "Um",
      changed: true,
    });
    expect(await textHistory(sql, "home.title")).toHaveLength(4);

    const original = history[2]?.id ?? "";
    expect(
      await restoreVersion(sql, { key: "home.title", versionId: original, editorId: owner }),
    ).toMatchObject({ ok: true, value: "Padrão", changed: true });
    expect(await readTextValues(sql)).toEqual({});
    // Undo after restoring the default brings the last edit back.
    expect(await undoText(sql, { key: "home.title", editorId: owner })).toMatchObject({
      value: "Um",
    });
  });

  it("refuses a version of another text", async () => {
    await saveText(sql, { key: "home.title", value: "Um", editorId: editor });
    const [version] = await textHistory(sql, "home.title");
    expect(
      await restoreVersion(sql, {
        key: "about.lead",
        versionId: version?.id ?? "",
        editorId: owner,
      }),
    ).toMatchObject({ ok: false, error: "not_found" });
  });
});

describe("own account", () => {
  it("shows the previous login and the recovery codes left", async () => {
    await login("dona@site.test");
    expect(await getAccount(sql, owner)).toMatchObject({
      email: "dona@site.test",
      role: "owner",
      recoveryCodesLeft: 10,
      previousLogin: null,
    });
  });

  it("changes the password with the current one and ends the other sessions", async () => {
    const mine = await login("dona@site.test");
    await sql`INSERT INTO stilus.sessions (token_hash, editor_id, expires_at)
      VALUES ('other', ${owner}, now() + interval '1 hour')`;
    expect(
      await changePassword(
        sql,
        {
          editorId: owner,
          currentPassword: "errada errada",
          newPassword: "nova senha comprida",
          sessionToken: mine,
        },
        ctx,
        FAST,
      ),
    ).toEqual({ ok: false, error: "invalid_password" });
    expect(
      await changePassword(
        sql,
        { editorId: owner, currentPassword: PASSWORD, newPassword: "curta", sessionToken: mine },
        ctx,
        FAST,
      ),
    ).toEqual({ ok: false, error: "too_short" });
    expect(
      await changePassword(
        sql,
        {
          editorId: owner,
          currentPassword: PASSWORD,
          newPassword: "nova senha comprida",
          sessionToken: mine,
        },
        ctx,
        FAST,
      ),
    ).toEqual({ ok: true });
    expect(await validateSession(sql, mine)).not.toBeNull();
    expect(await sql`SELECT 1 FROM stilus.sessions WHERE token_hash = 'other'`).toHaveLength(0);
    expect(
      await startLogin(sql, { email: "dona@site.test", password: PASSWORD }, ctx, auth),
    ).toEqual({
      ok: false,
      error: "invalid_credentials",
    });
  });

  it("locks and ends every session after 5 wrong confirmations", async () => {
    const mine = await login("dona@site.test");
    for (let i = 0; i < 4; i += 1) {
      expect(await confirmPassword(sql, owner, "errada errada", ctx, FAST)).toEqual({
        ok: false,
        error: "invalid_password",
      });
    }
    expect(await confirmPassword(sql, owner, "errada errada", ctx, FAST)).toEqual({
      ok: false,
      error: "too_many_attempts",
    });
    expect(await validateSession(sql, mine)).toBeNull();
    expect(await confirmPassword(sql, owner, PASSWORD, ctx, FAST)).toEqual({
      ok: false,
      error: "too_many_attempts",
    });
  });

  it("regenerates recovery codes", async () => {
    await login("dona@site.test");
    const codes = await regenerateRecoveryCodes(sql, owner, ctx);
    expect(codes).toHaveLength(10);
    expect(await getAccount(sql, owner)).toMatchObject({ recoveryCodesLeft: 10 });
  });
});

describe("owner managing editors", () => {
  it("invites an editor with a temporary password", async () => {
    const invited = await inviteEditor(
      sql,
      { email: "Caio@Site.test", role: "editor", byEditorId: owner },
      FAST,
    );
    expect(invited).toMatchObject({ ok: true, email: "caio@site.test" });
    expect(
      await inviteEditor(sql, { email: "caio@site.test", role: "editor", byEditorId: owner }, FAST),
    ).toEqual({
      ok: false,
      error: "exists",
    });
    expect(
      await inviteEditor(sql, { email: "nope", role: "editor", byEditorId: owner }, FAST),
    ).toEqual({
      ok: false,
      error: "invalid_email",
    });
    const list = await listManagedEditors(sql);
    expect(list.map((e) => [e.email, e.role, e.mustChangePassword])).toEqual([
      ["dona@site.test", "owner", false],
      ["bia@site.test", "editor", false],
      ["caio@site.test", "editor", true],
    ]);
  });

  it("resets another editor, never themself", async () => {
    expect(
      await resetOtherEditor(sql, { editorId: owner, twoFactor: false, byEditorId: owner }, FAST),
    ).toEqual({
      ok: false,
      error: "self",
    });
    const reset = await resetOtherEditor(
      sql,
      { editorId: editor, twoFactor: true, byEditorId: owner },
      FAST,
    );
    expect(reset).toMatchObject({ ok: true, email: "bia@site.test" });
  });

  it("disables and enables editors, but keeps the last owner", async () => {
    const session = await login("bia@site.test");
    expect(
      await setEditorDisabled(sql, { editorId: editor, disabled: true, byEditorId: owner }),
    ).toEqual({ ok: true });
    expect(await validateSession(sql, session)).toBeNull();
    expect(
      await setEditorDisabled(sql, { editorId: editor, disabled: false, byEditorId: owner }),
    ).toEqual({ ok: true });

    const other = (await createEditor(sql, { email: "outra@site.test", role: "owner" }, FAST)).id;
    expect(
      await setEditorDisabled(sql, { editorId: other, disabled: true, byEditorId: owner }),
    ).toEqual({ ok: true });
    // Nobody disables themself.
    expect(
      await setEditorDisabled(sql, { editorId: owner, disabled: true, byEditorId: owner }),
    ).toEqual({
      ok: false,
      error: "self",
    });
    // With two owners one can be disabled; then the remaining one is the last owner.
    await setEditorDisabled(sql, { editorId: other, disabled: false, byEditorId: owner });
    await setEditorDisabled(sql, { editorId: owner, disabled: true, byEditorId: other });
    expect(
      await setEditorDisabled(sql, { editorId: other, disabled: true, byEditorId: editor }),
    ).toEqual({
      ok: false,
      error: "last_owner",
    });
  });

  it("unlocks a locked editor", async () => {
    for (let i = 0; i < 5; i += 1)
      await startLogin(sql, { email: "bia@site.test", password: "errada errada" }, ctx, auth);
    expect((await listManagedEditors(sql)).find((e) => e.email === "bia@site.test")?.locked).toBe(
      true,
    );
    expect(await unlockEditor(sql, { editorId: editor, byEditorId: owner })).toEqual({ ok: true });
    expect((await listManagedEditors(sql)).find((e) => e.email === "bia@site.test")?.locked).toBe(
      false,
    );
  });

  it("shows recent activity with who did it", async () => {
    await saveText(sql, { key: "home.title", value: "Um", editorId: editor });
    const [latest] = await recentActivity(sql, 5);
    expect(latest).toMatchObject({
      action: "text.updated",
      email: "bia@site.test",
      detail: { key: "home.title" },
    });
  });
});
