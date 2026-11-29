import { SIGNATURE_HEADER, signWebhookBody } from "@davimurta/stilus-shared";
import { and, asc, eq, lte, sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { activityLog, revalidationRetries, sites } from "../db/schema";

export type NotifyOptions = {
  fetchImpl?: typeof fetch;
  /** Delay before each attempt, in ms. Its length is the number of attempts. */
  delays?: number[];
  timeoutMs?: number;
  now?: () => number;
};

const DEFAULT_DELAYS = [0, 300, 1000];
const DEFAULT_TIMEOUT_MS = 3000;

/** Background retries after the in-request attempts: 30 s, 1, 2, 4… minutes, capped at 1 hour. */
export const MAX_BACKGROUND_ATTEMPTS = 10;
const FIRST_RETRY_SECONDS = 30;
const MAX_RETRY_SECONDS = 60 * 60;
/** A claimed retry is hidden from other workers for this long (covers a crash mid-attempt). */
const CLAIM_LEASE_SECONDS = 5 * 60;

export function retryDelaySeconds(attempt: number): number {
  return Math.min(FIRST_RETRY_SECONDS * 2 ** Math.max(attempt - 1, 0), MAX_RETRY_SECONDS);
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type SiteTarget = { revalidateUrl: string; revalidateSecret: string };

/** One signed call to the site's webhook. Never throws. */
async function callWebhook(
  site: SiteTarget,
  payload: { siteId: string; keys: string[] },
  { fetchImpl, timeoutMs, now }: Required<Pick<NotifyOptions, "fetchImpl" | "timeoutMs" | "now">>,
): Promise<{ ok: true } | { ok: false; error: string }> {
  // Signed per attempt, so a retry never carries a stale timestamp.
  const body = JSON.stringify({ ...payload, ts: now() });
  try {
    const response = await fetchImpl(site.revalidateUrl, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        [SIGNATURE_HEADER]: signWebhookBody(body, site.revalidateSecret),
      },
      body,
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
    return response.ok ? { ok: true } : { ok: false, error: `HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

async function findSite(db: Database, siteId: string): Promise<SiteTarget | undefined> {
  const [site] = await db
    .select({ revalidateUrl: sites.revalidateUrl, revalidateSecret: sites.revalidateSecret })
    .from(sites)
    .where(eq(sites.id, siteId))
    .limit(1);
  return site;
}

async function recordSuccess(
  db: Database,
  input: { siteId: string; keys: string[]; userId: string | null; background?: boolean },
) {
  await db.delete(revalidationRetries).where(eq(revalidationRetries.siteId, input.siteId));
  await db.insert(activityLog).values({
    userId: input.userId,
    siteId: input.siteId,
    action: "revalidate.sent",
    detail: JSON.stringify({
      keys: input.keys,
      ...(input.background ? { background: true } : {}),
    }),
  });
}

/**
 * Schedules background retries after a failure. A new failure keeps the schedule of retries
 * already running; when they had run out, a new edit gives the site a fresh set.
 */
export async function scheduleRetry(
  db: Database,
  input: { siteId: string; error: string },
  now = new Date(),
) {
  const next = new Date(now.getTime() + retryDelaySeconds(1) * 1000);
  await db
    .insert(revalidationRetries)
    .values({ siteId: input.siteId, nextAttemptAt: next, lastError: input.error })
    .onConflictDoUpdate({
      target: revalidationRetries.siteId,
      set: {
        lastError: input.error,
        updatedAt: now,
        status: "pending",
        attempts: sql`CASE WHEN ${revalidationRetries.status} = 'failed' THEN 0 ELSE ${revalidationRetries.attempts} END`,
        nextAttemptAt: sql`CASE WHEN ${revalidationRetries.status} = 'failed' THEN ${next.toISOString()}::timestamptz ELSE ${revalidationRetries.nextAttemptAt} END`,
      },
    });
}

/**
 * Calls the site's revalidation webhook (signed), retrying with backoff inside the request.
 * Every revalidation starts here, whether the edit came from the overlay or the panel.
 * Returns false when every attempt failed: the failure is written to activity_log and background
 * retries are scheduled.
 */
export async function notifySite(
  db: Database,
  input: { siteId: string; keys: string[]; userId: string | null },
  {
    fetchImpl = fetch,
    delays = DEFAULT_DELAYS,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    now = Date.now,
  }: NotifyOptions = {},
): Promise<boolean> {
  const site = await findSite(db, input.siteId);
  if (!site) return false;

  let lastError = "";
  for (const delay of delays) {
    if (delay > 0) await sleep(delay);
    const result = await callWebhook(site, input, { fetchImpl, timeoutMs, now });
    if (result.ok) {
      await recordSuccess(db, input);
      return true;
    }
    lastError = result.error;
  }

  await db.insert(activityLog).values({
    userId: input.userId,
    siteId: input.siteId,
    action: "revalidate.failed",
    detail: JSON.stringify({ keys: input.keys, attempts: delays.length, error: lastError }),
  });
  await scheduleRetry(db, { siteId: input.siteId, error: lastError }, new Date(now()));
  return false;
}

export type RetryRunResult = { attempted: number; succeeded: number; gaveUp: number };

/**
 * Runs the background retries that are due. Safe with several panel instances: each retry is
 * claimed with FOR UPDATE SKIP LOCKED and a lease before the call.
 */
export async function runDueRetries(
  db: Database,
  {
    fetchImpl = fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    now = Date.now,
    limit = 20,
  }: Omit<NotifyOptions, "delays"> & { limit?: number } = {},
): Promise<RetryRunResult> {
  const current = new Date(now());
  const lease = new Date(current.getTime() + CLAIM_LEASE_SECONDS * 1000);
  const claimed = await db.transaction(async (tx) => {
    const due = await tx
      .select({ siteId: revalidationRetries.siteId, attempts: revalidationRetries.attempts })
      .from(revalidationRetries)
      .where(
        and(
          eq(revalidationRetries.status, "pending"),
          lte(revalidationRetries.nextAttemptAt, current),
        ),
      )
      .orderBy(asc(revalidationRetries.nextAttemptAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    for (const row of due) {
      await tx
        .update(revalidationRetries)
        .set({ nextAttemptAt: lease })
        .where(eq(revalidationRetries.siteId, row.siteId));
    }
    return due;
  });

  const result: RetryRunResult = { attempted: 0, succeeded: 0, gaveUp: 0 };
  for (const { siteId, attempts: previous } of claimed) {
    const site = await findSite(db, siteId);
    if (!site) continue;
    result.attempted += 1;
    const attempt = previous + 1;
    const call = await callWebhook(site, { siteId, keys: [] }, { fetchImpl, timeoutMs, now });
    if (call.ok) {
      await recordSuccess(db, { siteId, keys: [], userId: null, background: true });
      result.succeeded += 1;
      continue;
    }
    const gaveUp = attempt >= MAX_BACKGROUND_ATTEMPTS;
    const finished = new Date(now());
    await db
      .update(revalidationRetries)
      .set({
        attempts: attempt,
        lastError: call.error,
        updatedAt: finished,
        status: gaveUp ? "failed" : "pending",
        nextAttemptAt: new Date(finished.getTime() + retryDelaySeconds(attempt + 1) * 1000),
      })
      .where(eq(revalidationRetries.siteId, siteId));
    await db.insert(activityLog).values({
      siteId,
      action: "revalidate.failed",
      detail: JSON.stringify({ background: true, attempt, gaveUp, error: call.error }),
    });
    if (gaveUp) result.gaveUp += 1;
  }
  return result;
}

export type RevalidationStatus =
  | { pending: false }
  | {
      pending: true;
      since: Date;
      error: string;
      /** Background attempts made so far (the in-request ones are not counted). */
      attempts: number;
      /** When the next background attempt runs; null when the retries ran out. */
      nextAttemptAt: Date | null;
    };

/** Pending while the site has not answered: background retries are running or ran out. */
export async function getRevalidationStatus(
  db: Database,
  siteId: string,
): Promise<RevalidationStatus> {
  const [retry] = await db
    .select()
    .from(revalidationRetries)
    .where(eq(revalidationRetries.siteId, siteId))
    .limit(1);
  if (!retry) return { pending: false };
  return {
    pending: true,
    since: retry.createdAt,
    error: retry.lastError,
    attempts: retry.attempts,
    nextAttemptAt: retry.status === "failed" ? null : retry.nextAttemptAt,
  };
}
