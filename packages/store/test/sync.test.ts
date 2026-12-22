import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createEditor, migrate, readTextValues, saveText, syncTexts } from "../src/index.js";
import { resetStilusSchema, testClient } from "./helpers.js";

const sql = testClient();

beforeEach(async () => {
  await resetStilusSchema(sql);
  await migrate(sql);
});
afterAll(async () => {
  await sql.end();
});

const row = async (key: string) =>
  (
    await sql`
      SELECT default_value, value, description, page, multiline, max_length,
             orphaned_at IS NOT NULL AS orphaned
      FROM stilus.texts WHERE key = ${key}`
  )[0];

describe("syncTexts", () => {
  it("creates new keys that follow the code", async () => {
    const result = await syncTexts(sql, [
      {
        key: "home.title",
        defaultValue: "Oi",
        kind: "line",
        maxLength: 160,
        description: "Título",
      },
      { key: "home.lead", defaultValue: "Texto", kind: "multiline", maxLength: null },
    ]);
    expect(result).toEqual({ created: ["home.title", "home.lead"], orphaned: [], unchanged: [] });
    expect(await row("home.title")).toEqual({
      default_value: "Oi",
      value: null,
      description: "Título",
      page: "home",
      multiline: false,
      max_length: 160,
      orphaned: false,
    });
    expect(await row("home.lead")).toMatchObject({ multiline: true, max_length: null });
    expect(await readTextValues(sql)).toEqual({});
  });

  it("refreshes metadata, keeps edited values and clears or keeps the limit", async () => {
    await syncTexts(sql, [
      { key: "home.title", defaultValue: "Oi", maxLength: 160 },
      { key: "home.lead", defaultValue: "Texto", maxLength: 500 },
    ]);
    const { id } = await createEditor(
      sql,
      { email: "a@site.test", role: "editor" },
      { passwordCost: 10 },
    );
    await saveText(sql, { key: "home.title", value: "Editado", editorId: id });

    const result = await syncTexts(sql, [
      { key: "home.title", defaultValue: "Olá", maxLength: null, page: "inicio" },
      { key: "home.lead", defaultValue: "Texto novo" },
    ]);
    expect(result).toEqual({ created: [], orphaned: [], unchanged: ["home.title", "home.lead"] });
    expect(await row("home.title")).toMatchObject({
      default_value: "Olá",
      value: "Editado",
      page: "inicio",
      max_length: null,
    });
    // Absent limit (older CLI): kept.
    expect(await row("home.lead")).toMatchObject({ default_value: "Texto novo", max_length: 500 });
  });

  it("orphans keys that left the code and brings them back with their value", async () => {
    await syncTexts(sql, [
      { key: "home.a", defaultValue: "A" },
      { key: "home.b", defaultValue: "B" },
    ]);
    const { id } = await createEditor(
      sql,
      { email: "a@site.test", role: "editor" },
      { passwordCost: 10 },
    );
    await saveText(sql, { key: "home.b", value: "B editado", editorId: id });

    expect(await syncTexts(sql, [{ key: "home.a", defaultValue: "A" }])).toEqual({
      created: [],
      orphaned: ["home.b"],
      unchanged: ["home.a"],
    });
    expect(await row("home.b")).toMatchObject({ orphaned: true, value: "B editado" });
    expect(await readTextValues(sql)).toEqual({});
    // Already orphan: not reported again.
    expect((await syncTexts(sql, [{ key: "home.a", defaultValue: "A" }])).orphaned).toEqual([]);

    await syncTexts(sql, [
      { key: "home.a", defaultValue: "A" },
      { key: "home.b", defaultValue: "B" },
    ]);
    expect(await readTextValues(sql)).toEqual({ "home.b": "B editado" });
    expect(await sql`SELECT count(*)::int AS n FROM stilus.text_versions`).toEqual([{ n: 2 }]);
  });

  it("refuses an empty or duplicated list", async () => {
    await expect(syncTexts(sql, [])).rejects.toThrow(/empty sync/);
    await expect(
      syncTexts(sql, [
        { key: "home.a", defaultValue: "A" },
        { key: "home.a", defaultValue: "B" },
      ]),
    ).rejects.toThrow(/Duplicate/);
  });

  it("logs the counts", async () => {
    await syncTexts(sql, [{ key: "home.a", defaultValue: "A" }]);
    expect(await sql`SELECT detail FROM stilus.activity WHERE action = 'texts.synced'`).toEqual([
      { detail: { created: 1, orphaned: 0, unchanged: 0 } },
    ]);
  });
});
