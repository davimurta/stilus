import { createClient, migrate, startLogin, createSecretBox } from "@davimurta/stilus-store";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { STORE_TEST_DATABASE_URL } from "../../store/test/env.js";
import { runEditor } from "../src/editor.js";
import { run } from "../src/run.js";

const sql = createClient(STORE_TEST_DATABASE_URL, { max: 1 });
const env = { STILUS_DATABASE_URL: STORE_TEST_DATABASE_URL };

beforeEach(async () => {
  await sql`DROP SCHEMA IF EXISTS stilus CASCADE`;
  await migrate(sql);
});
afterAll(async () => {
  await sql.end();
});

function io(extra: Record<string, string | undefined> = env) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l), env: extra },
  };
}

const editor = (args: string[], t = io()) => runEditor(args, t.io, { passwordCost: 10 });
const password = (out: string[]) =>
  out.find((line) => line.startsWith("Temporary password: "))?.slice(20) ?? "";
const auth = { secretBox: createSecretBox("x".repeat(32)), passwordCost: 10 };
const ctx = { ip: null, userAgent: null };

describe("stilus editor", () => {
  it("adds an owner whose temporary password works once and must be changed", async () => {
    const t = io();
    expect(await editor(["add", "--email", "Ana@Site.test", "--role", "owner"], t)).toBe(0);
    expect(t.out[0]).toBe("Editor created: Ana@Site.test (owner)");
    const temporary = password(t.out);
    expect(temporary).toMatch(/^([a-z2-9]{5}-){3}[a-z2-9]{5}$/);
    expect(
      await startLogin(sql, { email: "ana@site.test", password: temporary }, ctx, auth),
    ).toMatchObject({
      ok: true,
      step: "enroll",
      mustChangePassword: true,
    });
  });

  it("refuses a duplicate and an unknown role", async () => {
    await editor(["add", "--email", "ana@site.test"]);
    const dup = io();
    expect(await editor(["add", "--email", "ANA@site.test"], dup)).toBe(1);
    expect(dup.err).toEqual(["An editor with the email ana@site.test already exists."]);
    const role = io();
    expect(await editor(["add", "--email", "b@site.test", "--role", "admin"], role)).toBe(1);
    expect(role.err).toEqual(["--role must be owner or editor."]);
  });

  it("resets access with a new temporary password", async () => {
    const added = io();
    await editor(["add", "--email", "ana@site.test"], added);
    const t = io();
    expect(await editor(["reset", "--email", "ana@site.test", "--two-factor"], t)).toBe(0);
    expect(t.out.slice(0, 2)).toEqual([
      "Access reset: ana@site.test",
      "Sessions ended. The authenticator was removed: it is set up again at the next login.",
    ]);
    expect(password(t.out)).not.toBe(password(added.out));
    const unknown = io();
    expect(await editor(["reset", "--email", "x@site.test"], unknown)).toBe(1);
    expect(unknown.err).toEqual(["No editor with the email x@site.test."]);
  });

  it("lists editors without secrets", async () => {
    await editor(["add", "--email", "ana@site.test", "--role", "owner"]);
    await editor(["add", "--email", "bia@site.test"]);
    const t = io();
    expect(await editor(["list"], t)).toBe(0);
    expect(t.out).toEqual([
      "ana@site.test  (owner, 2FA not set up, never logged in)",
      "bia@site.test  (editor, 2FA not set up, never logged in)",
    ]);
  });

  it("explains a database that was never migrated", async () => {
    await sql`DROP SCHEMA stilus CASCADE`;
    const t = io();
    expect(await editor(["list"], t)).toBe(1);
    expect(t.err).toEqual(["The Stilus tables were not found. Run `stilus migrate`."]);
  });

  it("is wired into the CLI", async () => {
    const t = io({});
    expect(await run(["editor", "list"], t.io)).toBe(1);
    expect(t.err[0]).toMatch(/Missing STILUS_DATABASE_URL/);
    const usage = io();
    expect(await run(["editor"], usage.io)).toBe(1);
    expect(usage.err[0]).toMatch(/stilus editor add --email/);
  });
});
