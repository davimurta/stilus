import type { SyncKey } from "@davimurta/stilus-shared";
import { createClient, importTexts, migrate, syncTexts } from "@davimurta/stilus-store";
import { z } from "zod";
import type { Io } from "./run.js";
import { readSyncConfig, type SyncConfig } from "./sync.js";

const textsSchema = z.object({ texts: z.record(z.string(), z.string()) });

/** The current texts of a site on the central panel (0.2), read with its site key. */
export async function fetchPanelTexts(
  config: SyncConfig,
  fetchImpl: typeof fetch = fetch,
): Promise<Record<string, string>> {
  const response = await fetchImpl(
    `${config.apiUrl}/api/v1/sites/${encodeURIComponent(config.siteId)}/texts`,
    {
      headers: { authorization: `Bearer ${config.siteKey}` },
      signal: AbortSignal.timeout(30_000),
    },
  );
  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const message =
      (body as { error?: { message?: string } } | null)?.error?.message ?? response.statusText;
    throw new Error(`Reading the panel failed (${response.status}): ${message}`);
  }
  const parsed = textsSchema.safeParse(body);
  if (!parsed.success) throw new Error("Reading the panel failed: unexpected answer.");
  return parsed.data.texts;
}

/**
 * `stilus import`: moves a site from the central panel to its own database. Creates the tables,
 * registers the keys found in the code, then copies the panel's edited values. Texts already
 * edited in the site are kept, so it can run again safely. Editors are not copied: each one is
 * added with `stilus editor add` and sets up two factors.
 */
export async function runImport(keys: SyncKey[], io: Io): Promise<number> {
  if (!io.env.STILUS_DATABASE_URL) {
    io.err("STILUS_DATABASE_URL is not set: import copies the panel's texts into it.");
    return 1;
  }
  let config: SyncConfig;
  try {
    config = readSyncConfig(io.env);
  } catch (error) {
    io.err(
      `${error instanceof Error ? error.message : String(error)} ` +
        "Import reads the panel with the site's old settings.",
    );
    return 1;
  }

  let panelTexts: Record<string, string>;
  try {
    panelTexts = await fetchPanelTexts(config, io.fetchImpl);
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return 1;
  }

  let sql;
  try {
    sql = createClient(io.env.STILUS_DATABASE_URL, { max: 1 });
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return 1;
  }
  try {
    for (const id of await migrate(sql)) io.out(`applied  ${id}`);
    const synced = await syncTexts(sql, keys);
    io.out(`Registered ${keys.length} text(s) from the code (${synced.created.length} new).`);
    const result = await importTexts(sql, panelTexts);
    io.out(
      `Imported ${result.imported.length} text(s) from the panel: ` +
        `${result.unchanged.length} unchanged, ${result.kept.length} kept, ` +
        `${result.unknown.length} not in the code, ${result.invalid.length} refused.`,
    );
    for (const key of result.imported) io.out(`  + ${key}`);
    for (const key of result.kept) io.out(`  = ${key} (already edited in the site, kept)`);
    for (const key of result.unknown) io.out(`  ? ${key} (not in the code, skipped)`);
    for (const { key, message } of result.invalid) io.err(`  ! ${key}: ${message}`);
    io.out("");
    io.out("Next: add the editors with `stilus editor add --email … --role owner|editor`,");
    io.out("then remove STILUS_API_URL, STILUS_SITE_ID, STILUS_SITE_KEY and");
    io.out("STILUS_REVALIDATE_SECRET from the site once it reads from its own database.");
    return 0;
  } catch (error) {
    // Never echo the URL: it carries the database password.
    io.err(`Import failed: ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
