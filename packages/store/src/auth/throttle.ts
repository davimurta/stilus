import type { Queryable } from "../client.js";

export type ThrottleLimit = {
  maxFailures: number;
  windowSeconds: number;
  lockSeconds: number;
  maxLockSeconds: number;
};

/** Per email: 5 failures (password or code) in 15 minutes lock for 15 minutes, doubling to 24 h. */
export const EMAIL_LIMIT: ThrottleLimit = {
  maxFailures: 5,
  windowSeconds: 15 * 60,
  lockSeconds: 15 * 60,
  maxLockSeconds: 24 * 60 * 60,
};

/** Per IP (best-effort, proxy headers can lie): 30 failures in 15 minutes. */
export const IP_LIMIT: ThrottleLimit = { ...EMAIL_LIMIT, maxFailures: 30 };

export const emailKey = (email: string) => `email:${email}`;
export const ipKey = (ip: string) => `ip:${ip}`;

export async function isLocked(sql: Queryable, key: string, now: Date): Promise<boolean> {
  const [row] = await sql<{ locked: boolean }[]>`
    SELECT coalesce(locked_until > ${now}, false) AS locked FROM stilus.throttles WHERE key = ${key}`;
  return row?.locked ?? false;
}

/**
 * Counts one failure; returns true when it locked the key. Failures older than the window start
 * over; after a quiet day the lock length starts over too.
 */
export async function recordFailure(
  sql: Queryable,
  key: string,
  limit: ThrottleLimit,
  now: Date,
): Promise<boolean> {
  const [row] = await sql<{ failures: number; lock_count: number }[]>`
    INSERT INTO stilus.throttles AS t (key, failures, window_start)
    VALUES (${key}, 1, ${now})
    ON CONFLICT (key) DO UPDATE SET
      failures = CASE
        WHEN t.window_start < ${now}::timestamptz - make_interval(secs => ${limit.windowSeconds})
        THEN 1 ELSE t.failures + 1 END,
      lock_count = CASE
        WHEN t.window_start < ${now}::timestamptz - interval '1 day'
          AND (t.locked_until IS NULL OR t.locked_until < ${now}::timestamptz - interval '1 day')
        THEN 0 ELSE t.lock_count END,
      window_start = CASE
        WHEN t.window_start < ${now}::timestamptz - make_interval(secs => ${limit.windowSeconds})
        THEN ${now} ELSE t.window_start END
    RETURNING failures, lock_count`;
  if (!row || row.failures < limit.maxFailures) return false;
  const seconds = Math.min(limit.lockSeconds * 2 ** row.lock_count, limit.maxLockSeconds);
  await sql`
    UPDATE stilus.throttles SET
      failures = 0,
      window_start = ${now},
      lock_count = lock_count + 1,
      locked_until = ${now}::timestamptz + make_interval(secs => ${seconds})
    WHERE key = ${key}`;
  return true;
}

export async function clearThrottle(sql: Queryable, key: string): Promise<void> {
  await sql`DELETE FROM stilus.throttles WHERE key = ${key}`;
}
