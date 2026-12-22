// Resets the example site's own database (0.3.0): stilus schema, migrations and one edited text.
import postgres from "postgres";
import { createClient, migrate } from "../../packages/store/src/index";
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
  await migrate(sql);
  await sql`
    INSERT INTO stilus.texts (key, default_value, value, max_length)
    VALUES ('home.hero.title', 'Consertos rápidos, feitos com cuidado', ${SITE_DB_TITLE}, 160)`;
  // Registered but never edited: the edit test changes it and undoes back to the code's default.
  await sql`
    INSERT INTO stilus.texts (key, default_value, max_length)
    VALUES ('contact.hours', 'Horário: segunda a sexta, das 8h às 18h', 160)`;
} finally {
  await sql.end();
}
