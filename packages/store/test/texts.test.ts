import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { StoreNotMigratedError, migrate, readTextValues } from "../src/index.js";
import { resetStilusSchema, testClient } from "./helpers.js";

const sql = testClient();

beforeEach(async () => {
  await resetStilusSchema(sql);
});
afterAll(async () => {
  await sql.end();
});

describe("readTextValues", () => {
  it("returns only the edited texts, by key", async () => {
    await migrate(sql);
    await sql`
      INSERT INTO stilus.texts (key, default_value, value) VALUES
        ('home.a', 'Oi', 'Olá'),
        ('home.b', 'Padrão', NULL),
        ('home.c', 'Linha', '')`;
    expect(await readTextValues(sql)).toEqual({ "home.a": "Olá", "home.c": "" });
  });

  it("explains that the schema was never migrated", async () => {
    await expect(readTextValues(sql)).rejects.toBeInstanceOf(StoreNotMigratedError);
    await expect(readTextValues(sql)).rejects.toThrow("Run `stilus migrate`");
  });
});
