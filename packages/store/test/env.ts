/** Database for the store's integration tests (docker compose, see docker/postgres-init.sql). */
export const STORE_TEST_DATABASE_URL =
  process.env.STORE_TEST_DATABASE_URL ??
  "postgres://stilus:stilus@localhost:54329/stilus_store_test";
