import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  createEditor,
  importTexts,
  migrate,
  readTextValues,
  saveText,
  syncTexts,
  textHistory,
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
  await syncTexts(sql, [
    { key: "home.title", defaultValue: "Padrão", maxLength: 20 },
    { key: "home.lead", defaultValue: "Linha", kind: "multiline" },
    { key: "home.edited", defaultValue: "Código" },
    { key: "home.same", defaultValue: "Igual" },
    { key: "home.gone", defaultValue: "x" },
  ]);
  await syncTexts(sql, [
    { key: "home.title", defaultValue: "Padrão", maxLength: 20 },
    { key: "home.lead", defaultValue: "Linha", kind: "multiline" },
    { key: "home.edited", defaultValue: "Código" },
    { key: "home.same", defaultValue: "Igual" },
  ]);
  await saveText(sql, { key: "home.edited", value: "Editado aqui", editorId });
});
afterAll(async () => {
  await sql.end();
});

const panel = {
  "home.title": "Do painel",
  "home.lead": "Duas\nlinhas",
  "home.edited": "Do painel também",
  "home.same": "Igual",
  "home.gone": "Antigo",
  "about.missing": "Sem chave",
};

describe("importTexts", () => {
  it("copies edited values, keeps site edits and reports the rest", async () => {
    expect(await importTexts(sql, panel)).toEqual({
      imported: ["home.lead", "home.title"],
      unchanged: ["home.same"],
      kept: ["home.edited"],
      unknown: ["about.missing", "home.gone"],
      invalid: [],
    });
    expect(await readTextValues(sql)).toEqual({
      "home.title": "Do painel",
      "home.lead": "Duas\nlinhas",
      "home.edited": "Editado aqui",
    });
    const history = await textHistory(sql, "home.title");
    expect(history.map((v) => [v.value, v.isDefault, v.imported])).toEqual([
      ["Do painel", false, true],
      ["Padrão", true, false],
    ]);
    const [activity] = await sql<{ detail: { count: number } }[]>`
      SELECT detail FROM stilus.activity WHERE action = 'texts.imported'`;
    expect(activity?.detail).toEqual({ count: 2 });
  });

  it("changes nothing the second time", async () => {
    await importTexts(sql, panel);
    const again = await importTexts(sql, panel);
    expect(again.imported).toEqual([]);
    expect(again.unchanged).toEqual(["home.lead", "home.same", "home.title"]);
    expect(await textHistory(sql, "home.title")).toHaveLength(2);
  });

  it("refuses values this site does not accept and can be undone to the code", async () => {
    const result = await importTexts(sql, {
      "home.title": "Um título comprido demais para o limite",
      "home.same": "Duas\nlinhas",
      "home.lead": "Importado",
    });
    expect(result.invalid.map((entry) => entry.key)).toEqual(["home.same", "home.title"]);
    expect(await undoText(sql, { key: "home.lead", editorId })).toMatchObject({
      ok: true,
      value: "Linha",
    });
    expect(await readTextValues(sql)).not.toHaveProperty("home.lead");
  });
});
