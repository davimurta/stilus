import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient, readTextValues, textHistory } from "@davimurta/stilus-store";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { STORE_TEST_DATABASE_URL } from "../../store/test/env.js";
import { run } from "../src/run.js";

const sql = createClient(STORE_TEST_DATABASE_URL, { max: 1 });
const SITE_ID = "00000000-0000-4000-8000-000000000001";
const PANEL = {
  STILUS_DATABASE_URL: STORE_TEST_DATABASE_URL,
  STILUS_SITE_ID: SITE_ID,
  STILUS_API_URL: "https://panel.test/",
  STILUS_SITE_KEY: "site-key-123",
};

beforeEach(async () => {
  await sql`DROP SCHEMA IF EXISTS stilus CASCADE`;
});
afterAll(async () => {
  await sql.end();
});

function project() {
  const root = mkdtempSync(join(tmpdir(), "stilus-import-"));
  writeFileSync(
    join(root, "page.tsx"),
    'import { Text } from "@davimurta/stilus-next";\n' +
      'const a = <Text k="home.title" maxLength={20}>Olá</Text>;\n' +
      'const b = <Text k="home.lead">Linha</Text>;',
  );
  return root;
}

function io(env: Record<string, string | undefined>, fetchImpl?: typeof fetch) {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: { out: (l: string) => out.push(l), err: (l: string) => err.push(l), env, fetchImpl },
  };
}

const answer = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status }));

describe("stilus import", () => {
  it("registers the keys and copies the panel's edited texts", async () => {
    const fetchImpl = answer(200, {
      texts: { "home.title": "Do painel", "home.lead": "Linha", "old.key": "x" },
    });
    const t = io(PANEL, fetchImpl as unknown as typeof fetch);
    expect(await run(["import", project()], t.io)).toBe(0);
    expect(fetchImpl).toHaveBeenCalledWith(
      `https://panel.test/api/v1/sites/${SITE_ID}/texts`,
      expect.objectContaining({ headers: { authorization: "Bearer site-key-123" } }),
    );
    expect(t.out.slice(0, 5)).toEqual([
      "applied  0001_initial",
      "Registered 2 text(s) from the code (2 new).",
      "Imported 1 text(s) from the panel: 1 unchanged, 0 kept, 1 not in the code, 0 refused.",
      "  + home.title",
      "  ? old.key (not in the code, skipped)",
    ]);
    expect(await readTextValues(sql)).toEqual({ "home.title": "Do painel" });
    expect((await textHistory(sql, "home.title"))[0]).toMatchObject({ imported: true });

    // Running again changes nothing.
    const again = io(PANEL, fetchImpl as unknown as typeof fetch);
    expect(await run(["import", project()], again.io)).toBe(0);
    expect(again.out[1]).toBe(
      "Imported 0 text(s) from the panel: 2 unchanged, 0 kept, 1 not in the code, 0 refused.",
    );
  });

  it("needs the database and the panel settings, and never prints them", async () => {
    const noDb = io({ ...PANEL, STILUS_DATABASE_URL: undefined });
    expect(await run(["import", project()], noDb.io)).toBe(1);
    expect(noDb.err.join("\n")).toContain("STILUS_DATABASE_URL is not set");

    const noPanel = io({ STILUS_DATABASE_URL: STORE_TEST_DATABASE_URL });
    expect(await run(["import", project()], noPanel.io)).toBe(1);
    expect(noPanel.err.join("\n")).toContain("STILUS_SITE_ID");

    const refused = io(
      PANEL,
      answer(401, {
        error: { message: "Missing or invalid site API key." },
      }) as unknown as typeof fetch,
    );
    expect(await run(["import", project()], refused.io)).toBe(1);
    expect(refused.err).toEqual([
      "Reading the panel failed (401): Missing or invalid site API key.",
    ]);
    const printed = [...noDb.err, ...noPanel.err, ...refused.err].join("\n");
    expect(printed).not.toContain("site-key-123");
    expect(printed).not.toContain(STORE_TEST_DATABASE_URL);
  });
});
