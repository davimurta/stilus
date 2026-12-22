import "server-only";
import { cache } from "react";
import { readDatabaseConfig, readServerConfig } from "./config.js";
import { loadDatabaseTextMap } from "./database-texts.js";
import { fetchTextMap, resolveText, type TextMap } from "./fetch-texts.js";

let warnedAboutConfig = false;

/** The site's text map, fetched once per request/revalidation (deduplicated with React.cache). */
export const getTextMap = cache(async (): Promise<TextMap | null> => {
  const database = readDatabaseConfig();
  if (database) return loadDatabaseTextMap(database.databaseUrl);

  const { config, problem } = readServerConfig();
  if (!config) {
    if (!warnedAboutConfig) {
      warnedAboutConfig = true;
      console.warn(
        `[stilus] Missing STILUS_DATABASE_URL or invalid panel settings (${problem}). Using default texts.`,
      );
    }
    return null;
  }
  return fetchTextMap(config);
});

/** Read by the CLI and sent on sync; not used at runtime. */
export type TextOptions = {
  /** Shown to editors on the panel. */
  description?: string;
  /** Character limit, enforced by the API. */
  maxLength?: number;
};

/**
 * Text for places outside JSX (metadata, alt, placeholder).
 * `fallback` is the default text, used when the API has no value or is unavailable.
 */
export async function t(
  key: string,
  fallback: string,
  // eslint-disable-next-line @typescript-eslint/no-unused-vars -- read by the CLI only
  options?: TextOptions,
): Promise<string> {
  return resolveText(await getTextMap(), key, fallback);
}

/** A text for a Client Component: serializable, passed as a prop to `<EditableText text={…} />`. */
export type EditableTextValue = {
  k: string;
  value: string;
  multiline?: boolean;
  maxLength?: number;
};

/**
 * Like `t()`, for texts rendered by Client Components. Call it in a Server Component and pass the
 * result to `<EditableText>` (from `@davimurta/stilus-next/client`), which makes it editable.
 * The CLI reads the key, the default text and the options from this call.
 */
export async function editableText(
  key: string,
  fallback: string,
  options: TextOptions & { multiline?: boolean } = {},
): Promise<EditableTextValue> {
  return {
    k: key,
    value: await t(key, fallback),
    ...(options.multiline ? { multiline: true } : {}),
    ...(options.maxLength !== undefined ? { maxLength: options.maxLength } : {}),
  };
}
