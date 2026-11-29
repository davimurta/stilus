import { eq } from "drizzle-orm";
import { describe, expect, it, vi } from "vitest";
import { activityLog, revalidationRetries } from "@/db/schema";
import {
  getRevalidationStatus,
  MAX_BACKGROUND_ATTEMPTS,
  notifySite,
  retryDelaySeconds,
  runDueRetries,
} from "@/lib/revalidation";
import { createSite, db } from "../helpers";

const answering = (status: number) => vi.fn(async () => new Response(null, { status }));
const failing = () => vi.fn(async () => Promise.reject(new Error("connect ECONNREFUSED")));

async function retryOf(siteId: string) {
  const [row] = await db()
    .select()
    .from(revalidationRetries)
    .where(eq(revalidationRetries.siteId, siteId));
  return row;
}

/** A failed save at `start`: the in-request attempts fail and background retries are scheduled. */
async function failedSave(siteId: string, start: number) {
  await notifySite(
    db(),
    { siteId, keys: ["home.title"], userId: null },
    { fetchImpl: failing(), delays: [0], now: () => start },
  );
}

describe("retryDelaySeconds", () => {
  it("doubles from 30 seconds up to one hour", () => {
    expect([1, 2, 3, 4, 5, 6, 7, 8, 9].map(retryDelaySeconds)).toEqual([
      30, 60, 120, 240, 480, 960, 1920, 3600, 3600,
    ]);
  });
});

describe("background retries", () => {
  it("are scheduled 30 seconds after the in-request attempts fail", async () => {
    const { site } = await createSite();
    const start = Date.parse("2026-11-29T12:00:00Z");
    await failedSave(site.id, start);

    expect(await retryOf(site.id)).toMatchObject({
      status: "pending",
      attempts: 0,
      lastError: "connect ECONNREFUSED",
      nextAttemptAt: new Date(start + 30_000),
    });
  });

  it("run only when due, and a success clears them and is logged", async () => {
    const { site } = await createSite();
    const start = Date.parse("2026-11-29T12:00:00Z");
    await failedSave(site.id, start);

    const early = answering(200);
    expect(await runDueRetries(db(), { fetchImpl: early, now: () => start + 10_000 })).toEqual({
      attempted: 0,
      succeeded: 0,
      gaveUp: 0,
    });
    expect(early).not.toHaveBeenCalled();

    const webhook = answering(200);
    expect(await runDueRetries(db(), { fetchImpl: webhook, now: () => start + 31_000 })).toEqual({
      attempted: 1,
      succeeded: 1,
      gaveUp: 0,
    });
    const [url, init] = webhook.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(site.revalidateUrl);
    expect(new Headers(init.headers).get("x-stilus-signature")).toMatch(/^[0-9a-f]{64}$/);
    expect(await retryOf(site.id)).toBeUndefined();
    expect(await getRevalidationStatus(db(), site.id)).toEqual({ pending: false });
    const actions = await db()
      .select({ action: activityLog.action, detail: activityLog.detail })
      .from(activityLog)
      .where(eq(activityLog.siteId, site.id));
    expect(actions.at(-1)).toEqual({
      action: "revalidate.sent",
      detail: JSON.stringify({ keys: [], background: true }),
    });
  });

  it("back off after each failure and give up after the last attempt", async () => {
    const { site } = await createSite();
    let clock = Date.parse("2026-11-29T12:00:00Z");
    await failedSave(site.id, clock);

    for (let attempt = 1; attempt <= MAX_BACKGROUND_ATTEMPTS; attempt += 1) {
      const scheduled = await retryOf(site.id);
      if (!scheduled) throw new Error("No retry scheduled.");
      clock = scheduled.nextAttemptAt.getTime();
      const run = await runDueRetries(db(), { fetchImpl: answering(503), now: () => clock });
      expect(run.attempted).toBe(1);
      const row = await retryOf(site.id);
      expect(row?.attempts).toBe(attempt);
      if (attempt < MAX_BACKGROUND_ATTEMPTS) {
        expect(row?.status).toBe("pending");
        expect(row?.nextAttemptAt.getTime()).toBe(clock + retryDelaySeconds(attempt + 1) * 1000);
      } else {
        expect(row?.status).toBe("failed");
        expect(run.gaveUp).toBe(1);
      }
    }

    // Given up: nothing runs any more, and the panel shows it with no next attempt.
    const later = answering(200);
    await runDueRetries(db(), { fetchImpl: later, now: () => clock + 10 * 3600_000 });
    expect(later).not.toHaveBeenCalled();
    expect(await getRevalidationStatus(db(), site.id)).toEqual({
      pending: true,
      since: expect.any(Date),
      error: "HTTP 503",
      attempts: MAX_BACKGROUND_ATTEMPTS,
      nextAttemptAt: null,
    });

    // A new edit that also fails starts a fresh set of retries.
    await failedSave(site.id, clock);
    expect(await retryOf(site.id)).toMatchObject({ status: "pending", attempts: 0 });
  });

  it("keep their schedule when another save fails meanwhile", async () => {
    const { site } = await createSite();
    const start = Date.parse("2026-11-29T12:00:00Z");
    await failedSave(site.id, start);
    await runDueRetries(db(), { fetchImpl: answering(500), now: () => start + 30_000 });
    const before = await retryOf(site.id);

    await failedSave(site.id, start + 40_000);
    const after = await retryOf(site.id);
    expect(after?.attempts).toBe(1);
    expect(after?.nextAttemptAt).toEqual(before?.nextAttemptAt);
  });

  it("are cleared by a successful revalidation from a save or the panel", async () => {
    const { site } = await createSite();
    await failedSave(site.id, Date.now());
    await notifySite(
      db(),
      { siteId: site.id, keys: [], userId: null },
      { fetchImpl: answering(200), delays: [0] },
    );
    expect(await retryOf(site.id)).toBeUndefined();
  });

  it("are claimed once when two workers run at the same time", async () => {
    const { site } = await createSite();
    const start = Date.parse("2026-11-29T12:00:00Z");
    await failedSave(site.id, start);
    const slow = vi.fn(
      () => new Promise<Response>((resolve) => setTimeout(() => resolve(new Response(null)), 50)),
    );
    const runs = await Promise.all([
      runDueRetries(db(), { fetchImpl: slow, now: () => start + 31_000 }),
      runDueRetries(db(), { fetchImpl: slow, now: () => start + 31_000 }),
    ]);
    expect(slow).toHaveBeenCalledTimes(1);
    expect(runs.map((run) => run.attempted).sort()).toEqual([0, 1]);
  });
});

describe("GET /api/v1/cron/revalidations", () => {
  const call = async (authorization?: string) => {
    const { GET } = await import("@/app/api/v1/cron/revalidations/route");
    return GET(
      new Request("http://panel.test/api/v1/cron/revalidations", {
        headers: authorization ? { authorization } : {},
      }),
    );
  };

  it("is disabled without CRON_SECRET", async () => {
    delete process.env.CRON_SECRET;
    expect((await call("Bearer anything")).status).toBe(404);
  });

  it("needs the secret, then runs the due retries", async () => {
    process.env.CRON_SECRET = "cron-secret-for-tests-0000000000";
    try {
      expect((await call()).status).toBe(401);
      expect((await call("Bearer wrong")).status).toBe(401);
      const { site } = await createSite();
      await failedSave(site.id, Date.now() - 60_000);
      vi.stubGlobal("fetch", answering(200));
      const response = await call("Bearer cron-secret-for-tests-0000000000");
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ attempted: 1, succeeded: 1, gaveUp: 0 });
      expect(await retryOf(site.id)).toBeUndefined();
    } finally {
      delete process.env.CRON_SECRET;
      vi.unstubAllGlobals();
    }
  });
});
