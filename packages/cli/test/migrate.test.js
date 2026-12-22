import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createClient } from "@davimurta/stilus-store";
import { STORE_TEST_DATABASE_URL } from "../../store/test/env";
import { run } from "../src/run";
const sql = createClient(STORE_TEST_DATABASE_URL, { max: 1 });
beforeEach(async () => {
  await sql`DROP SCHEMA IF EXISTS stilus CASCADE`;
});
afterAll(async () => {
  await sql.end();
});
function io(env) {
  const out = [];
  const err = [];
  return {
    out,
    err,
    io: { out: (l) => out.push(l), err: (l) => err.push(l), env },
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
//# sourceMappingURL=migrate.test.js.map
