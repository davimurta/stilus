import {
  createClient,
  createEditor,
  migrate,
  saveText,
  syncTexts,
  textHistory,
  totpCode,
  totpStep,
} from "@davimurta/stilus-store";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { STORE_TEST_DATABASE_URL } from "../../store/test/env.js";

vi.mock("next/cache.js", () => ({
  unstable_cache: <T>(fn: () => Promise<T>) => fn,
  revalidateTag: () => {},
}));

const { createStilusHandlers } = await import("../src/handlers.js");

const sql = createClient(STORE_TEST_DATABASE_URL, { max: 2 });
const PASSWORD = "uma senha bem comprida";
const env = {
  STILUS_DATABASE_URL: STORE_TEST_DATABASE_URL,
  STILUS_SECRET: "test-only-stilus-secret-0000000000000000",
};
const revalidated: string[] = [];
const handlers = createStilusHandlers({
  env,
  revalidate: (tag) => revalidated.push(tag),
  database: { sql, passwordCost: 10 },
});

type Jar = Map<string, string>;

async function post(action: string, body: unknown, jar: Jar = new Map()) {
  const headers = new Headers({
    host: "site.test",
    origin: "http://site.test",
    "content-type": "application/json",
  });
  if (jar.size > 0) headers.set("cookie", [...jar].map(([n, v]) => `${n}=${v}`).join("; "));
  const response = await handlers.POST(
    new Request(`http://site.test/api/stilus/${action}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ stilus: action.split("/") }) },
  );
  for (const cookie of response.headers.getSetCookie()) {
    const [pair] = cookie.split(";");
    const [name, ...rest] = (pair ?? "").split("=");
    if (!name) continue;
    if (/Max-Age=0/.test(cookie)) jar.delete(name);
    else jar.set(name, rest.join("="));
  }
  return response;
}

async function loginAs(email: string, role: "owner" | "editor"): Promise<Jar> {
  await createEditor(sql, { email, role, password: PASSWORD }, { passwordCost: 10 });
  const jar: Jar = new Map();
  await post("login", { email, password: PASSWORD }, jar);
  const enroll = (await (await post("login/enroll", {}, jar)).json()) as { secret: string };
  const verify = await post(
    "login/verify",
    { code: totpCode(enroll.secret, totpStep(new Date())) },
    jar,
  );
  expect(verify.status).toBe(200);
  return jar;
}

beforeEach(async () => {
  revalidated.length = 0;
  await sql`DROP SCHEMA IF EXISTS stilus CASCADE`;
  await migrate(sql);
  await syncTexts(sql, [
    { key: "home.title", defaultValue: "Padrão", maxLength: 40 },
    { key: "home.meta", defaultValue: "Meta" },
  ]);
});
afterAll(async () => {
  await sql.end();
});

describe("menu for editors", () => {
  it("lists the texts and the account, but not the editors", async () => {
    const jar = await loginAs("bia@site.test", "editor");
    const response = await post("menu/overview", {}, jar);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const body = (await response.json()) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(["account", "texts"]);
    expect(body.account).toMatchObject({
      email: "bia@site.test",
      role: "editor",
      recoveryCodesLeft: 10,
    });
    expect((body.texts as { key: string }[]).map((text) => text.key)).toEqual([
      "home.meta",
      "home.title",
    ]);
  });

  it("shows the history and restores a version, revalidating the pages", async () => {
    const jar = await loginAs("bia@site.test", "editor");
    await post("save", { key: "home.title", value: "Um" }, jar);
    await post("save", { key: "home.title", value: "Dois" }, jar);
    const history = (await (await post("menu/history", { key: "home.title" }, jar)).json()) as {
      versions: { id: string; value: string; email: string | null }[];
    };
    expect(history.versions.map((v) => [v.value, v.email])).toEqual([
      ["Dois", "bia@site.test"],
      ["Um", "bia@site.test"],
      ["Padrão", null],
    ]);
    revalidated.length = 0;
    const restore = await post(
      "menu/restore",
      { key: "home.title", versionId: history.versions[1]?.id },
      jar,
    );
    expect(await restore.json()).toEqual({ key: "home.title", value: "Um", changed: true });
    expect(revalidated).toEqual(["stilus:texts"]);
  });

  it("refuses the owner's actions", async () => {
    const jar = await loginAs("bia@site.test", "editor");
    const response = await post(
      "menu/editors/invite",
      { password: PASSWORD, email: "x@site.test", role: "owner" },
      jar,
    );
    expect(response.status).toBe(403);
    expect(await sql`SELECT 1 FROM stilus.editors WHERE email = 'x@site.test'`).toHaveLength(0);
  });

  it("changes the password with the current one", async () => {
    const jar = await loginAs("bia@site.test", "editor");
    const wrong = await post(
      "menu/password",
      { currentPassword: "errada errada", newPassword: "nova senha comprida" },
      jar,
    );
    expect(wrong.status).toBe(403);
    expect(await wrong.json()).toMatchObject({ error: { message: "Senha atual incorreta." } });
    const ok = await post(
      "menu/password",
      { currentPassword: PASSWORD, newPassword: "nova senha comprida" },
      jar,
    );
    expect(await ok.json()).toEqual({ ok: true });
    // The current session survives.
    expect((await post("menu/overview", {}, jar)).status).toBe(200);
  });

  it("logs out after 5 wrong confirmations", async () => {
    const jar = await loginAs("bia@site.test", "editor");
    for (let i = 0; i < 4; i += 1) {
      expect((await post("menu/recovery-codes", { password: "errada errada" }, jar)).status).toBe(
        403,
      );
    }
    const locked = await post("menu/recovery-codes", { password: "errada errada" }, jar);
    expect(locked.status).toBe(429);
    expect(jar.has("stilus_session")).toBe(false);
  });

  it("replaces the authenticator after the password and a code from the new app", async () => {
    const jar = await loginAs("bia@site.test", "editor");
    expect((await post("menu/two-factor/start", { password: "errada errada" }, jar)).status).toBe(
      403,
    );
    const started = await post("menu/two-factor/start", { password: PASSWORD }, jar);
    expect(started.status).toBe(200);
    const body = (await started.json()) as { secret: string; uri: string; qr: string[] };
    expect(body.uri).toMatch(/^otpauth:\/\/totp\/Stilus%20\(site\.test\)/);
    expect(body.qr.every((row) => /^[01]+$/.test(row))).toBe(true);

    const wrong = await post("menu/two-factor/confirm", { code: "000000" }, jar);
    expect(wrong.status).toBe(400);
    const ok = await post(
      "menu/two-factor/confirm",
      { code: totpCode(body.secret, totpStep(new Date())) },
      jar,
    );
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { recoveryCodes: string[] }).recoveryCodes).toHaveLength(10);
    expect((await post("menu/overview", {}, jar)).status).toBe(200);
  });

  it("tells the login form when a recovery code was used", async () => {
    const fresh = await loginAs("rui@site.test", "editor");
    const codes = (
      (await (await post("menu/recovery-codes", { password: PASSWORD }, fresh)).json()) as {
        recoveryCodes: string[];
      }
    ).recoveryCodes;
    const jar: Jar = new Map();
    await post("login", { email: "rui@site.test", password: PASSWORD }, jar);
    const verify = await post("login/verify", { code: codes[0] }, jar);
    expect(await verify.json()).toMatchObject({ method: "recovery", recoveryCodesLeft: 9 });
  });

  it("needs a session", async () => {
    expect((await post("menu/overview", {})).status).toBe(401);
  });
});

describe("menu for owners", () => {
  it("adds editors and activity to the overview", async () => {
    const jar = await loginAs("dona@site.test", "owner");
    const body = (await (await post("menu/overview", {}, jar)).json()) as {
      editors: { email: string }[];
      activity: { action: string }[];
      selfId: string;
    };
    expect(body.editors.map((e) => e.email)).toEqual(["dona@site.test"]);
    expect(body.activity[0]?.action).toBe("login.succeeded");
    expect(body.selfId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("invites, resets, disables and unlocks with the current password", async () => {
    const jar = await loginAs("dona@site.test", "owner");
    const refused = await post(
      "menu/editors/invite",
      { password: "errada errada", email: "caio@site.test", role: "editor" },
      jar,
    );
    expect(refused.status).toBe(403);

    const invited = (await (
      await post(
        "menu/editors/invite",
        { password: PASSWORD, email: "caio@site.test", role: "editor" },
        jar,
      )
    ).json()) as { email: string; temporaryPassword: string };
    expect(invited.email).toBe("caio@site.test");
    expect(invited.temporaryPassword).toMatch(/^([a-z2-9]{5}-){3}[a-z2-9]{5}$/);

    const [caio] = await sql<
      { id: string }[]
    >`SELECT id FROM stilus.editors WHERE email = 'caio@site.test'`;
    const id = caio?.id;
    const reset = await post(
      "menu/editors/reset",
      { password: PASSWORD, editorId: id, twoFactor: true },
      jar,
    );
    expect(await reset.json()).toMatchObject({ ok: true, email: "caio@site.test" });
    expect(
      await (
        await post(
          "menu/editors/disable",
          { password: PASSWORD, editorId: id, disabled: true },
          jar,
        )
      ).json(),
    ).toEqual({ ok: true });
    expect(
      await (await post("menu/editors/unlock", { password: PASSWORD, editorId: id }, jar)).json(),
    ).toEqual({ ok: true });

    const [self] = await sql<
      { id: string }[]
    >`SELECT id FROM stilus.editors WHERE email = 'dona@site.test'`;
    const selfDisable = await post(
      "menu/editors/disable",
      { password: PASSWORD, editorId: self?.id, disabled: true },
      jar,
    );
    expect(selfDisable.status).toBe(409);
  });
});

it("menu restore ignores versions of other texts", async () => {
  const jar = await loginAs("bia@site.test", "editor");
  const [bia] = await sql<{ id: string }[]>`SELECT id FROM stilus.editors`;
  await saveText(sql, { key: "home.meta", value: "x", editorId: bia?.id ?? "" });
  const [version] = await textHistory(sql, "home.meta");
  const response = await post("menu/restore", { key: "home.title", versionId: version?.id }, jar);
  expect(response.status).toBe(404);
});
