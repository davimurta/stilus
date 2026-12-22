import { createClient, type Sql } from "../src/index.js";
import { STORE_TEST_DATABASE_URL } from "./env.js";

export function testClient(max = 2): Sql {
  return createClient(STORE_TEST_DATABASE_URL, { max });
}

/** Drops everything Stilus created, leaving the rest of the database alone. */
export async function resetStilusSchema(sql: Sql): Promise<void> {
  await sql`DROP SCHEMA IF EXISTS stilus CASCADE`;
}
