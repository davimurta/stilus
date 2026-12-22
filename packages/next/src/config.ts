import { z } from "zod";

const serverConfigSchema = z.object({
  STILUS_SITE_ID: z.uuid(),
  STILUS_API_URL: z.url(),
  STILUS_SITE_KEY: z.string().min(1),
});

export type ServerConfig = {
  siteId: string;
  apiUrl: string;
  siteKey: string;
};

/**
 * Reads the server-only Stilus settings. Returns null when they are missing or invalid,
 * so a site without configuration still builds and renders its default texts.
 */
export function readServerConfig(env: Record<string, string | undefined> = process.env) {
  const parsed = serverConfigSchema.safeParse(env);
  if (!parsed.success) {
    return {
      config: null,
      problem: parsed.error.issues.map((issue) => issue.path.join(".")).join(", "),
    } as const;
  }
  return {
    config: {
      siteId: parsed.data.STILUS_SITE_ID,
      apiUrl: parsed.data.STILUS_API_URL.replace(/\/+$/, ""),
      siteKey: parsed.data.STILUS_SITE_KEY,
    } satisfies ServerConfig,
    problem: null,
  } as const;
}

const handlerConfigSchema = serverConfigSchema.extend({
  STILUS_REVALIDATE_SECRET: z.string().min(32),
});

export type HandlerConfig = ServerConfig & { revalidateSecret: string };

/** Settings needed by the route handlers (login, save, revalidation webhook). */
export function readHandlerConfig(
  env: Record<string, string | undefined> = process.env,
): HandlerConfig | null {
  const parsed = handlerConfigSchema.safeParse(env);
  if (!parsed.success) return null;
  return {
    siteId: parsed.data.STILUS_SITE_ID,
    apiUrl: parsed.data.STILUS_API_URL.replace(/\/+$/, ""),
    siteKey: parsed.data.STILUS_SITE_KEY,
    revalidateSecret: parsed.data.STILUS_REVALIDATE_SECRET,
  };
}

export type DatabaseConfig = { databaseUrl: string };

/**
 * The site's own database (0.3.0). When `STILUS_DATABASE_URL` is set it wins over the central
 * panel settings above, which stay only until every site has moved.
 */
export function readDatabaseConfig(
  env: Record<string, string | undefined> = process.env,
): DatabaseConfig | null {
  const url = env.STILUS_DATABASE_URL?.trim();
  if (!url || !/^postgres(ql)?:\/\//.test(url)) return null;
  return { databaseUrl: url };
}

export type AuthConfig = DatabaseConfig & { secret: string };

/** `STILUS_SECRET` encrypts two-factor keys; at least 32 characters. */
export function readAuthConfig(
  env: Record<string, string | undefined> = process.env,
): { config: AuthConfig; problem: null } | { config: null; problem: string } | null {
  const database = readDatabaseConfig(env);
  if (!database) return null;
  const secret = env.STILUS_SECRET ?? "";
  if (secret.length < 32) {
    return { config: null, problem: "STILUS_SECRET is missing or shorter than 32 characters." };
  }
  return { config: { ...database, secret }, problem: null };
}
