import { createClient, migrate } from "@davimurta/stilus-store";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { STORE_TEST_DATABASE_URL } from "../../store/test/env.js";

// Outside Next there is no incremental cache: run the loader directly.
vi.mock("next/cache.js", () => ({
  unstable_cache: <T>(fn: () => Promise<T>) => fn,
}));

const { t, editableText } = await import("../src/server.js");
const sql = createClient(STORE_TEST_DATABASE_URL, { max: 1 });

beforeAll(async () => {
  await sql`DROP SCHEMA IF EXISTS stilus CASCADE`;
  await migrate(sql);
  await sql`
    INSERT INTO stilus.texts (key, default_value, value, max_length) VALUES
      ('home.title', 'Padrão antigo', 'Editado no banco', 160),
      ('home.lead', 'Padrão', NULL, NULL)`;
  vi.stubEnv("STILUS_DATABASE_URL", STORE_TEST_DATABASE_URL);
  // Panel settings are ignored when the site has its own database.
  vi.stubEnv("STILUS_SITE_ID", "00000000-0000-4000-8000-000000000001");
  vi.stubEnv("STILUS_API_URL", "https://panel.invalid");
  vi.stubEnv("STILUS_SITE_KEY", "stilus_sk_unused");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("the panel must not be called"))),
  );
});

afterAll(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await sql.end();
});

describe("texts from the site's own database", () => {
  it("shows the edited value", async () => {
    expect(await t("home.title", "Padrão do código")).toBe("Editado no banco");
  });

  it("shows the default from the code for texts nobody edited or synced", async () => {
    expect(await t("home.lead", "Padrão do código")).toBe("Padrão do código");
    expect(await t("home.new", "Texto novo")).toBe("Texto novo");
  });

  it("feeds editableText too", async () => {
    expect(await editableText("home.title", "x", { maxLength: 160 })).toEqual({
      k: "home.title",
      value: "Editado no banco",
      maxLength: 160,
    });
  });
});
