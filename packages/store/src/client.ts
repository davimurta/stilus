import postgres from "postgres";

export type Sql = postgres.Sql;
/** A client or an open transaction: helpers that only run queries accept either. */
export type Queryable = postgres.Sql | postgres.TransactionSql;

export type ClientOptions = {
  /** Connections kept by this process. Default 5; serverless functions may want 1. */
  max?: number;
};

/**
 * Opens a client for the site's database. Prepared statements are off, so transaction-mode
 * poolers (Supabase, Neon, PgBouncer) work.
 */
export function createClient(url: string, { max = 5 }: ClientOptions = {}): Sql {
  if (!/^postgres(ql)?:\/\//.test(url)) {
    throw new Error("STILUS_DATABASE_URL must be a postgres:// or postgresql:// URL.");
  }
  return postgres(url, {
    max,
    prepare: false,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  });
}
