import { createClient, createEditor, migrate, totpCode, totpStep } from "@davimurta/stilus-store";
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
let clock = new Date("2026-12-22T12:00:00Z");
const revalidated: string[] = [];
const handlers = (overrides: Record<string, string | undefined> = env) =>
  createStilusHandlers({
    env: overrides,
    revalidate: (tag) => revalidated.push(tag),
    database: { sql, now: () => clock, passwordCost: 10 },
  });

beforeEach(async () => {
  clock = new Date("2026-12-22T12:00:00Z");
  revalidated.length = 0;
  await sql`DROP SCHEMA IF EXISTS stilus CASCADE`;
  await migrate(sql);
});
afterAll(async () => {
  await sql.end();
});

type Jar = Map<string, string>;

function post(
  action: string,
  body: unknown,
  {
    jar = new Map(),
    https = false,
    origin,
    contentType = "application/json",
    ip = "203.0.113.9",
  }: {
    jar?: Jar;
    https?: boolean;
    origin?: string;
    contentType?: string;
    ip?: string;
  } = {},
) {
  const headers = new Headers({
    host: "site.test",
    origin: origin ?? `${https ? "https" : "http"}://site.test`,
    "content-type": contentType,
    "x-real-ip": ip,
    "user-agent": "vitest",
  });
  if (https) headers.set("x-forwarded-proto", "https");
  if (jar.size > 0) {
    headers.set("cookie", [...jar].map(([name, value]) => `${name}=${value}`).join("; "));
  }
  const request = new Request(`http://site.test/api/stilus/${action}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
  return handlers().POST(request, { params: Promise.resolve({ stilus: action.split("/") }) });
}

/** Applies Set-Cookie headers to the jar, like a browser. */
function store(jar: Jar, response: Response) {
  for (const cookie of response.headers.getSetCookie()) {
    const [pair] = cookie.split(";");
    const [name, ...rest] = (pair ?? "").split("=");
    if (!name) continue;
    if (/Max-Age=0/.test(cookie)) jar.delete(name);
    else jar.set(name, rest.join("="));
  }
  return response;
}

async function firstLogin(jar: Jar, https = false) {
  await createEditor(sql, { email: "ana@site.test", role: "owner" }, { passwordCost: 10 }).then(
    async ({ temporaryPassword }) => {
      const login = store(
        jar,
        await post(
          "login",
          { email: "ana@site.test", password: temporaryPassword },
          { jar, https },
        ),
      );
      expect(login.status).toBe(200);
    },
  );
  const enroll = store(jar, await post("login/enroll", {}, { jar, https }));
  const { secret } = (await enroll.json()) as { secret: string };
  const verify = store(
    jar,
    await post(
      "login/verify",
      { code: totpCode(secret, totpStep(clock)), newPassword: PASSWORD },
      { jar, https },
    ),
  );
  return { secret, verify };
}

describe("login with two factors (site database)", () => {
  it("goes from password to enrollment to a session, with strict cookies", async () => {
    const { temporaryPassword } = await createEditor(
      sql,
      { email: "ana@site.test", role: "owner" },
      { passwordCost: 10 },
    );
    const jar: Jar = new Map();

    const login = store(
      jar,
      await post("login", { email: "ana@site.test", password: temporaryPassword }, { jar }),
    );
    expect(login.status).toBe(200);
    expect(login.headers.get("cache-control")).toBe("no-store");
    expect(await login.json()).toEqual({ step: "enroll", mustChangePassword: true });
    const challenge = login.headers.getSetCookie()[0] ?? "";
    expect(challenge).toMatch(
      /^stilus_challenge=[\w-]{43}; Path=\/; SameSite=Strict; Max-Age=300; HttpOnly$/,
    );
    expect(jar.has("stilus_session")).toBe(false);

    const enroll = await post("login/enroll", {}, { jar });
    const enrollment = (await enroll.json()) as {
      secret: string;
      uri: string;
      qr: string[];
      email: string;
    };
    expect(enrollment.email).toBe("ana@site.test");
    expect(enrollment.uri).toMatch(
      /^otpauth:\/\/totp\/Stilus%20\(site\.test\)%3Aana%40site\.test\?secret=/,
    );
    expect(enrollment.qr.length).toBeGreaterThanOrEqual(21);
    for (const row of enrollment.qr)
      expect(row).toMatch(new RegExp(`^[01]{${enrollment.qr.length}}$`));

    const wrong = await post("login/verify", { code: "000000", newPassword: PASSWORD }, { jar });
    expect(wrong.status).toBe(401);
    expect(await wrong.json()).toMatchObject({ error: { code: "invalid_code" } });

    const verify = store(
      jar,
      await post(
        "login/verify",
        { code: totpCode(enrollment.secret, totpStep(clock)), newPassword: PASSWORD },
        { jar },
      ),
    );
    expect(verify.status).toBe(200);
    const body = (await verify.json()) as { editor: unknown; recoveryCodes: string[] };
    expect(body.editor).toEqual({ email: "ana@site.test", role: "owner" });
    expect(body.recoveryCodes).toHaveLength(10);
    const cookies = verify.headers.getSetCookie();
    expect(cookies[0]).toMatch(
      /^stilus_session=[\w-]{43}; Path=\/; SameSite=Strict; Max-Age=86400; HttpOnly$/,
    );
    expect(cookies[1]).toBe("stilus_edit=1; Path=/; SameSite=Lax; Max-Age=86400");
    expect(cookies[2]).toMatch(/^stilus_challenge=; .*Max-Age=0/);
    expect(jar.has("stilus_challenge")).toBe(false);

    const session = await post("session", {}, { jar });
    expect(await session.json()).toEqual({ editor: { email: "ana@site.test", role: "owner" } });

    store(jar, await post("logout", {}, { jar }));
    expect(jar.has("stilus_session")).toBe(false);
    expect(jar.has("stilus_edit")).toBe(false);
    const after = await post("session", {}, { jar: new Map([["stilus_session", "x"]]) });
    expect(after.status).toBe(401);
  });

  it("uses __Host- cookies with Secure over https", async () => {
    const jar: Jar = new Map();
    const { verify } = await firstLogin(jar, true);
    expect(verify.status).toBe(200);
    const [session] = verify.headers.getSetCookie();
    expect(session).toMatch(
      /^__Host-stilus_session=.*; Path=\/; SameSite=Strict; Max-Age=86400; HttpOnly; Secure$/,
    );
    expect(jar.has("__Host-stilus_session")).toBe(true);
    // The bare name is ignored over https, so a cookie planted over http cannot be used.
    const planted = new Map([["stilus_session", jar.get("__Host-stilus_session") ?? ""]]);
    expect((await post("session", {}, { jar: planted, https: true })).status).toBe(401);
    expect((await post("session", {}, { jar, https: true })).status).toBe(200);
  });

  it("answers the same to a wrong password and an unknown email, then locks", async () => {
    await createEditor(
      sql,
      { email: "ana@site.test", role: "owner", password: PASSWORD },
      { passwordCost: 10 },
    );
    const unknown = await post("login", { email: "x@site.test", password: PASSWORD });
    const wrong = await post("login", { email: "ana@site.test", password: "errada errada" });
    expect(unknown.status).toBe(401);
    expect(await wrong.json()).toEqual(await unknown.json());
    for (let i = 0; i < 4; i += 1)
      await post("login", { email: "ana@site.test", password: "errada errada" });
    const locked = await post("login", { email: "ana@site.test", password: PASSWORD });
    expect(locked.status).toBe(429);
    expect(await locked.json()).toMatchObject({ error: { code: "too_many_attempts" } });
  });

  it("records the client IP from the proxy header", async () => {
    await post(
      "login",
      { email: "x@site.test", password: "qualquer coisa" },
      { ip: "198.51.100.23" },
    );
    const [row] = await sql`SELECT ip, user_agent FROM stilus.activity`;
    expect(row).toEqual({ ip: "198.51.100.23", user_agent: "vitest" });
  });

  it("refuses other origins, non-JSON bodies and verify without a challenge", async () => {
    expect((await post("login", {}, { origin: "https://evil.test" })).status).toBe(403);
    expect((await post("login", {}, { contentType: "text/plain" })).status).toBe(415);
    const verify = await post("login/verify", { code: "123456" });
    expect(verify.status).toBe(401);
    expect(await verify.json()).toMatchObject({ error: { code: "challenge_expired" } });
  });

  it("needs STILUS_SECRET", async () => {
    const response = await handlers({ STILUS_DATABASE_URL: STORE_TEST_DATABASE_URL }).POST(
      new Request("http://site.test/api/stilus/login", { method: "POST" }),
      { params: Promise.resolve({ stilus: ["login"] }) },
    );
    expect(response.status).toBe(503);
  });
});

describe("editing (site database)", () => {
  beforeEach(async () => {
    await sql`
      INSERT INTO stilus.texts (key, default_value, max_length)
      VALUES ('home.title', 'Padrão', 20)`;
  });

  it("saves and undoes for a logged-in editor, revalidating the texts tag", async () => {
    const jar: Jar = new Map();
    await firstLogin(jar);

    const save = await post("save", { key: "home.title", value: "Novo título" }, { jar });
    expect(save.status).toBe(200);
    expect(await save.json()).toEqual({
      key: "home.title",
      value: "Novo título",
      changed: true,
      revalidated: true,
    });
    expect(revalidated).toEqual(["stilus:texts"]);

    const same = await post("save", { key: "home.title", value: "Novo título" }, { jar });
    expect(await same.json()).toMatchObject({ changed: false });
    expect(revalidated).toHaveLength(1);

    const undo = await post("undo", { key: "home.title" }, { jar });
    expect(await undo.json()).toMatchObject({ value: "Padrão", changed: true });
    expect(revalidated).toHaveLength(2);
    const nothing = await post("undo", { key: "home.title" }, { jar });
    expect(nothing.status).toBe(409);
  });

  it("explains limits and unknown keys", async () => {
    const jar: Jar = new Map();
    await firstLogin(jar);
    const long = await post("save", { key: "home.title", value: "x".repeat(21) }, { jar });
    expect(long.status).toBe(422);
    expect(await long.json()).toEqual({
      error: { code: "too_long", message: "O texto pode ter no máximo 20 caracteres." },
    });
    expect((await post("save", { key: "home.other", value: "x" }, { jar })).status).toBe(404);
    expect((await post("save", { key: "Not A Key", value: "x" }, { jar })).status).toBe(400);
  });

  it("needs a valid session and clears the cookies otherwise", async () => {
    const response = await post(
      "save",
      { key: "home.title", value: "Invasão" },
      { jar: new Map([["stilus_session", "forged"]]) },
    );
    expect(response.status).toBe(401);
    expect(response.headers.getSetCookie().join("\n")).toMatch(/stilus_edit=; .*Max-Age=0/);
    const [row] = await sql`SELECT value FROM stilus.texts WHERE key = 'home.title'`;
    expect(row?.value).toBeNull();
  });

  it("refuses an edit from another origin even with a session", async () => {
    const jar: Jar = new Map();
    await firstLogin(jar);
    const response = await post(
      "save",
      { key: "home.title", value: "CSRF" },
      { jar, origin: "https://evil.test" },
    );
    expect(response.status).toBe(403);
  });
});
