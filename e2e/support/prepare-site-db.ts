// Resets the example site's own database (0.3.0): `stilus sync` creates the tables and registers
// every key of the example site, then one text is edited before the build.
import postgres from "postgres";
import { run } from "../../packages/cli/src/run";
import { createClient } from "../../packages/store/src/index";
import { SITE_DATABASE_URL, SITE_DB_TITLE } from "./env";

const url = new URL(SITE_DATABASE_URL);
const databaseName = url.pathname.slice(1);
url.pathname = "/postgres";
const admin = postgres(url.toString(), { max: 1, onnotice: () => {} });
try {
  const existing = await admin`SELECT 1 FROM pg_database WHERE datname = ${databaseName}`;
  if (existing.length === 0) await admin.unsafe(`CREATE DATABASE "${databaseName}"`);
} finally {
  await admin.end();
}

const sql = createClient(SITE_DATABASE_URL, { max: 1 });
try {
  await sql`DROP SCHEMA IF EXISTS stilus CASCADE`;
  const code = await run(["sync", "apps/example-site"], {
    out: (line) => console.log(`[prepare-site-db] ${line}`),
    err: (line) => console.error(`[prepare-site-db] ${line}`),
    env: { STILUS_DATABASE_URL: SITE_DATABASE_URL },
  });
  if (code !== 0) throw new Error("stilus sync failed");
  await sql`UPDATE stilus.texts SET value = ${SITE_DB_TITLE} WHERE key = 'home.hero.title'`;
} finally {
  await sql.end();
}
