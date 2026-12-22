import postgres from "postgres";
import { STORE_TEST_DATABASE_URL } from "./env.js";

/** Creates the test database when the docker volume predates it. */
export default async function setup(): Promise<void> {
  const url = new URL(STORE_TEST_DATABASE_URL);
  const name = url.pathname.slice(1);
  url.pathname = "/postgres";
  const admin = postgres(url.toString(), { max: 1, onnotice: () => {} });
  try {
    const [row] = await admin`SELECT 1 FROM pg_database WHERE datname = ${name}`;
    if (!row) await admin.unsafe(`CREATE DATABASE "${name.replaceAll('"', '""')}"`);
  } finally {
    await admin.end();
  }
}
