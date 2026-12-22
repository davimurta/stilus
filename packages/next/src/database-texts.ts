import "server-only";
import { createClient, readTextValues, type Sql } from "@davimurta/stilus-store";
import { unstable_cache } from "next/cache.js";
import {
  DEFAULT_TIMEOUT_MS,
  REVALIDATE_SECONDS,
  withTimeout,
  type TextMap,
} from "./fetch-texts.js";

/** Cache tag of the texts read from the site's own database. Saving a text revalidates it. */
export const TEXTS_CACHE_TAG = "stilus:texts";

type Clients = Map<string, Sql>;
const globalClients = globalThis as typeof globalThis & { __stilusSqlClients?: Clients };

/** One client per URL and process, kept across hot reloads in development. */
export function getSql(databaseUrl: string): Sql {
  const clients = (globalClients.__stilusSqlClients ??= new Map());
  let sql = clients.get(databaseUrl);
  if (!sql) {
    sql = createClient(databaseUrl);
    clients.set(databaseUrl, sql);
  }
  return sql;
}

type CacheFn = <T>(
  fn: () => Promise<T>,
  keyParts: string[],
  options: { tags: string[]; revalidate: number },
) => () => Promise<T>;

export type DatabaseTextsOptions = {
  loadValues?: (databaseUrl: string) => Promise<Record<string, string>>;
  cacheFn?: CacheFn;
  timeoutMs?: number;
  warn?: (message: string) => void;
};

/**
 * Reads the edited texts from the site's database, cached with `TEXTS_CACHE_TAG` and the same
 * hourly safety net as before. Never throws: a failure is not cached (the next render tries
 * again) and callers render the defaults written in the code.
 */
export async function loadDatabaseTextMap(
  databaseUrl: string,
  {
    loadValues = (url) => readTextValues(getSql(url)),
    cacheFn = unstable_cache,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    warn = console.warn,
  }: DatabaseTextsOptions = {},
): Promise<TextMap | null> {
  const cached = cacheFn(() => withTimeout(loadValues(databaseUrl), timeoutMs), ["stilus-texts"], {
    tags: [TEXTS_CACHE_TAG],
    revalidate: REVALIDATE_SECONDS,
  });
  try {
    return await cached();
  } catch (error) {
    // Only the message: driver errors never carry the URL, and the URL holds the password.
    const reason = error instanceof Error ? error.message : String(error);
    warn(`[stilus] Database unreachable (${reason}). Using default texts.`);
    return null;
  }
}
