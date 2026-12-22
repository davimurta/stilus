import { describe, expect, it } from "vitest";
import { createClient } from "./client.js";

describe("createClient", () => {
  it("refuses a URL that is not Postgres", () => {
    expect(() => createClient("mysql://u:p@host/db")).toThrow(/postgres:\/\//);
  });

  it("does not connect until the first query", async () => {
    const sql = createClient("postgres://u:p@127.0.0.1:1/db");
    await sql.end();
  });
});
