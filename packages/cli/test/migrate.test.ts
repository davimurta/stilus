import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createClient } from "@davimurta/stilus-store";
import { STORE_TEST_DATABASE_URL } from "../../store/test/env.js";
import { run } from "../src/run.js";

const sql = createClient(STORE_TEST_DATABASE_URL, { max: 1 });

beforeEach(async () => {
  await sql`DROP SCHEMA IF EXISTS stilus CASCADE`;
});
afterAll(async () => {
  await sql.end();
});

function io(env: Record<string, string | undefined>) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l), env },
  };
}

describe("stilus migrate", () => {
  it("creates the tables, then reports that the database is up to date", async () => {
    const first = io({ STILUS_DATABASE_URL: STORE_TEST_DATABASE_URL });
    expect(await run(["migrate"], first.io)).toBe(0);
    expect(first.out).toEqual(["applied  0001_initial"]);

    const second = io({ STILUS_DATABASE_URL: STORE_TEST_DATABASE_URL });
    expect(await run(["migrate"], second.io)).toBe(0);
    expect(second.out).toEqual(["The database is up to date."]);
  });

  it("fails without echoing the password when the database cannot be reached", async () => {
    const t = io({ STILUS_DATABASE_URL: "postgres://user:s3cret-pass@127.0.0.1:1/db" });
    expect(await run(["migrate"], t.io)).toBe(1);
    expect(t.err.join("\n")).toMatch(/^Migration failed: /);
    expect(t.err.join("\n")).not.toContain("s3cret-pass");
  });
});
