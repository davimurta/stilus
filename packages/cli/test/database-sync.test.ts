import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@davimurta/stilus-store";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { STORE_TEST_DATABASE_URL } from "../../store/test/env.js";
import { run } from "../src/run.js";

const sql = createClient(STORE_TEST_DATABASE_URL, { max: 1 });

beforeEach(async () => {
  await sql`DROP SCHEMA IF EXISTS stilus CASCADE`;
});
afterAll(async () => {
  await sql.end();
});

function project(code: string) {
  const root = mkdtempSync(join(tmpdir(), "stilus-dbsync-"));
  writeFileSync(
    join(root, "page.tsx"),
    `import { Text, t } from "@davimurta/stilus-next";\n${code}`,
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

describe("stilus sync with STILUS_DATABASE_URL", () => {
  it("creates the tables, registers the keys and never calls the panel", async () => {
    const fetchImpl = vi.fn();
    const t = io(
      {
        STILUS_DATABASE_URL: STORE_TEST_DATABASE_URL,
        // Panel settings are ignored when the site has its own database.
        STILUS_SITE_ID: "00000000-0000-4000-8000-000000000001",
        STILUS_API_URL: "https://panel.invalid",
        STILUS_SITE_KEY: "unused",
      },
      fetchImpl as unknown as typeof fetch,
    );
    const root = project(
      'const a = <Text k="home.title" maxLength={160}>Olá</Text>;\n' +
        'const b = <Text k="home.lead" multiline>Linha</Text>;',
    );
    expect(await run(["sync", root], t.io)).toBe(0);
    expect(t.out).toEqual([
      "applied  0001_initial",
      "Synced 2 text(s): 2 created, 0 orphaned, 0 unchanged.",
      "  + home.title",
      "  + home.lead",
    ]);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(
      await sql`SELECT key, default_value, multiline, max_length FROM stilus.texts ORDER BY key`,
    ).toEqual([
      { key: "home.lead", default_value: "Linha", multiline: true, max_length: null },
      { key: "home.title", default_value: "Olá", multiline: false, max_length: 160 },
    ]);

    const again = io({ STILUS_DATABASE_URL: STORE_TEST_DATABASE_URL });
    expect(
      await run(["sync", project('const a = <Text k="home.title">Olá</Text>;')], again.io),
    ).toBe(0);
    expect(again.out).toEqual([
      "Synced 1 text(s): 0 created, 1 orphaned, 1 unchanged.",
      "  - home.lead (orphan)",
    ]);
  });

  it("fails without echoing the password", async () => {
    const t = io({ STILUS_DATABASE_URL: "postgres://u:s3cret-pass@127.0.0.1:1/db" });
    expect(await run(["sync", project('const a = <Text k="home.a">A</Text>;')], t.io)).toBe(1);
    expect(t.err.join("\n")).toMatch(/^Sync failed: /);
    expect(t.err.join("\n")).not.toContain("s3cret-pass");
  });
});
