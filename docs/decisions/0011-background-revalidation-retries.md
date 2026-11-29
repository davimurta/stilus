# 0011. Background revalidation retries (Phase 7)

Date: 2026-11-29
Status: accepted

## Context

A save calls the site's webhook up to 3 times inside the request. If the site is down or slow,
the text is saved but the site keeps the old one until the 1-hour ISR safety net, or until someone
clicks "Revalidar agora".

## Decision

- A `revalidation_retries` table (migration `0004`) holds at most one row per site while it has
  not answered: `status` (`pending`/`failed`), `attempts`, `next_attempt_at`, `last_error`.
  Any successful revalidation (save, undo, panel, retry) deletes it. The site revalidates its
  whole cache tag, so no keys are kept.
- After the in-request attempts fail, retries are scheduled 30 s later. Each failed retry doubles
  the delay, capped at 1 hour; after 10 background attempts (about 4 hours) the row becomes
  `failed`. A failure while retries run keeps their schedule; a new failed edit after they ran out
  starts a fresh set.
- `runDueRetries` claims due rows in a transaction with `FOR UPDATE SKIP LOCKED` and moves them
  5 minutes ahead (a lease) before calling, so several instances never call the same site twice
  and a crash mid-call is retried later. Each attempt is one signed call (3 s timeout) and is
  logged in `activity_log` (`revalidate.sent`/`revalidate.failed` with `background: true`).
- No job runner or extra service: on long-running servers `instrumentation.ts` starts an
  in-process interval (30 s, configurable, skipped during `next build`); serverless hosts call
  `GET /api/v1/cron/revalidations` with `Authorization: Bearer <CRON_SECRET>` (the Vercel Cron
  convention). The route answers 404 without `CRON_SECRET`.
- The panel's status now comes from this table: the site pages show the next attempt, the count
  and the last error, or that the retries ran out; `/admin/sites` shows each site's state.

## Consequences

- Railway needs no change. Vercel deployments need `CRON_SECRET` and a schedule.
- The e2e suite runs the worker every second and checks it with a fake site that fails, then
  recovers.
