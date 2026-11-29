import { createHash, timingSafeEqual } from "node:crypto";
import { getDb } from "@/db/client";
import { apiError, apiJson } from "@/lib/api-errors";
import { runDueRetries } from "@/lib/revalidation";

export const dynamic = "force-dynamic";

const digest = (value: string) => createHash("sha256").update(value).digest();

/**
 * Runs the due revalidation retries, for hosts without a long-running server (e.g. Vercel Cron,
 * which sends `Authorization: Bearer <CRON_SECRET>`). Disabled (404) without CRON_SECRET.
 */
async function handle(request: Request): Promise<Response> {
  const secret = process.env.CRON_SECRET;
  if (!secret) return apiError("not_found", "Not found.");
  const given = request.headers.get("authorization") ?? "";
  if (!timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) {
    return apiError("unauthorized", "Invalid credentials.");
  }
  return apiJson(await runDueRetries(getDb()));
}

export const GET = handle;
export const POST = handle;
