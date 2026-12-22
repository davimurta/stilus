import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  checkTextValue,
  createEditor,
  migrate,
  readTextValues,
  saveText,
  undoText,
} from "../src/index.js";
import { resetStilusSchema, testClient } from "./helpers.js";

const sql = testClient();
let editorId = "";

beforeEach(async () => {
  await resetStilusSchema(sql);
  await migrate(sql);
  editorId = (
    await createEditor(sql, { email: "ana@site.test", role: "editor" }, { passwordCost: 10 })
  ).id;
  await sql`
    INSERT INTO stilus.texts (key, default_value, multiline, max_length) VALUES
      ('home.title', 'Padrão', false, 20),
      ('home.lead', 'Linha', true, NULL)`;
});
afterAll(async () => {
  await sql.end();
});

const save = (key: string, value: string) => saveText(sql, { key, value, editorId });
const undo = (key: string) => undoText(sql, { key, editorId });

describe("saveText", () => {
  it("stores the value, a version and an activity row", async () => {
    expect(await save("home.title", "Novo título")).toEqual({
      ok: true,
      key: "home.title",
      value: "Novo título",
      changed: true,
    });
    expect(await readTextValues(sql)).toEqual({ "home.title": "Novo título" });
    const versions =
      await sql`SELECT value, is_default, editor_id FROM stilus.text_versions ORDER BY id`;
    expect(versions).toEqual([
      { value: "Padrão", is_default: true, editor_id: null },
      { value: "Novo título", is_default: false, editor_id: editorId },
    ]);
    expect(
      await sql`SELECT action, detail FROM stilus.activity WHERE action LIKE 'text.%'`,
    ).toEqual([{ action: "text.updated", detail: { key: "home.title" } }]);
  });

  it("does nothing when the value did not change", async () => {
    expect(await save("home.title", "Padrão")).toMatchObject({ ok: true, changed: false });
    expect(await sql`SELECT 1 FROM stilus.text_versions`).toHaveLength(0);
  });

  it("enforces the limit, single lines and plain characters", async () => {
    expect(await save("home.title", "x".repeat(21))).toMatchObject({
      ok: false,
      error: "too_long",
    });
    expect(await save("home.title", "duas\nlinhas")).toMatchObject({
      ok: false,
      error: "invalid_value",
    });
    expect(await save("home.lead", "duas\r\nlinhas")).toMatchObject({
      ok: true,
      value: "duas\nlinhas",
    });
    expect(await save("home.lead", "sino\u0007")).toMatchObject({
      ok: false,
      error: "invalid_value",
    });
  });

  it("stores markup as typed (it is escaped when rendered)", async () => {
    expect(await save("home.lead", "<b>oi</b>")).toMatchObject({ ok: true, value: "<b>oi</b>" });
  });

  it("refuses keys that were never synced", async () => {
    expect(await save("home.unknown", "x")).toMatchObject({ ok: false, error: "not_found" });
  });
});

describe("undoText", () => {
  it("walks back through the versions, then follows the code's default again", async () => {
    await save("home.title", "Um");
    await save("home.title", "Dois");
    expect(await undo("home.title")).toMatchObject({ ok: true, value: "Um" });
    expect(await readTextValues(sql)).toEqual({ "home.title": "Um" });
    expect(await undo("home.title")).toMatchObject({ ok: true, value: "Padrão" });
    const [row] = await sql`SELECT value FROM stilus.texts WHERE key = 'home.title'`;
    expect(row?.value).toBeNull();
    expect(await readTextValues(sql)).toEqual({});
    expect(await undo("home.title")).toMatchObject({ ok: false, error: "nothing_to_undo" });
  });

  it("restores an edited original as it was", async () => {
    await sql`UPDATE stilus.texts SET value = 'Importado' WHERE key = 'home.title'`;
    await save("home.title", "Novo");
    expect(await undo("home.title")).toMatchObject({ ok: true, value: "Importado" });
    expect(await readTextValues(sql)).toEqual({ "home.title": "Importado" });
  });

  it("refuses keys that were never synced", async () => {
    expect(await undo("home.unknown")).toMatchObject({ ok: false, error: "not_found" });
  });
});

describe("checkTextValue", () => {
  it("counts characters as people do and caps every text at 10 000", () => {
    expect(checkTextValue("👍".repeat(3), { multiline: false, maxLength: 3 })).toMatchObject({
      ok: true,
    });
    expect(checkTextValue("x".repeat(10_001), { multiline: true, maxLength: null })).toMatchObject({
      ok: false,
      error: "too_long",
    });
  });
});
