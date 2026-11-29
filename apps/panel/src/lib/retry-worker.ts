import { getDb } from "../db/client";
import { runDueRetries } from "./revalidation";

export const DEFAULT_RETRY_INTERVAL_MS = 30_000;

let started = false;

/**
 * Runs the due revalidation retries every `intervalMs` in this server process. Started once by
 * instrumentation.ts on long-running servers (Railway, `next start`). Overlapping runs are skipped,
 * and several instances are safe (retries are claimed with SKIP LOCKED).
 */
export function startRetryWorker(intervalMs = DEFAULT_RETRY_INTERVAL_MS): void {
  if (started) return;
  started = true;
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const result = await runDueRetries(getDb());
      if (result.attempted > 0) {
        console.info(
          `[stilus] revalidation retries: ${result.succeeded} of ${result.attempted} succeeded, ${result.gaveUp} gave up.`,
        );
      }
    } catch (error) {
      console.error("[stilus] revalidation retries failed", error);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), intervalMs);
  timer.unref();
}
