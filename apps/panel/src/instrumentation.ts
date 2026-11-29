/** Next.js calls this once when a server instance starts. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  // Serverless hosts use the cron route instead (GET /api/v1/cron/revalidations).
  if (process.env.STILUS_RETRY_WORKER === "off" || !process.env.DATABASE_URL) return;
  const { startRetryWorker } = await import("./lib/retry-worker");
  const interval = Number(process.env.STILUS_RETRY_INTERVAL_MS);
  startRetryWorker(Number.isInteger(interval) && interval >= 1000 ? interval : undefined);
}
