# 0012. Texts in the site's own database

Date: 2026-12-22
Status: accepted

## Context

Until 0.2.0 every site reads and writes its texts through the central panel (`apps/panel`), which
keeps all of them in one Postgres. One person running Stilus for many client sites would carry
the cost, the uptime and the responsibility for every client's data alone.

## Decision

- Each site keeps its texts in **its own Postgres**, given by `STILUS_DATABASE_URL`. The SDK reads
  and writes it directly from the server. The client pays for the database (a free Neon or Supabase
  plan is enough) and owns the data.
- Tables live in a separate **`stilus` schema**, so an existing database of the site can be reused
  without clashing with its tables.
- A new package, **`@davimurta/stilus-store`**, holds the schema, the migrations and the queries.
  It uses the `postgres` driver and plain SQL (no ORM in the client's site) and is shared by the SDK and the CLI.
- Migrations are plain SQL kept in code, applied in order by `stilus migrate` inside one
  transaction under an advisory lock, and recorded in `stilus.schema_migrations`.
- Connections: at most 5 per process and `prepare: false` by default, so transaction-mode poolers
  (Supabase, Neon, PgBouncer) work. Serverless hosts should use the pooled URL.
- Saving a text revalidates the cache tag **in the same process**: no webhook, no signature and no
  background retries (0011) are needed any more.
- Editors, sessions and two-factor secrets live in the same database (see 0013). Management (texts,
  history, editors, password) moves into the site, in a menu of the editor bar.
- Postgres only for now. SQLite does not survive on serverless disks; other databases can be added
  behind the same functions later.
- The central panel is frozen. After the import tool exists and kmspelavida has moved, it is
  removed (0.3.0 breaks compatibility, which is acceptable in 0.x).

## Reading (Phase 2)

- The SDK reads only the edited texts in one query through `unstable_cache` (tag `stilus:texts`,
  `revalidate: 3600`), the same model as the panel fetch of 0003. A failure throws inside the
  cached function, so it is never cached, and the page renders the defaults (5 s timeout).
- `STILUS_DATABASE_URL` wins over the panel settings while both modes exist. One client per URL is
  kept on `globalThis`, so hot reloads do not open new pools.
- Verified with `next build` on 16.4.6: the edited text is prerendered, and with the database down
  the build still passes with the defaults.

## Editing (Phase 4)

- `save` and `undo` check the session (0013), validate the value like the panel did (limit in
  code points, a hard cap of 10 000, single line unless multiline, no control characters) and
  call `revalidateTag("stilus:texts", { expire: 0 })` in the same request, so the next request
  already renders the new text.
- Only keys registered by `stilus sync` can be edited (404 otherwise): an editor can never add
  rows.
- Versions keep the panel's stack. The first edit records the value it replaced, marked
  `is_default` when it was the code's default; undoing back to it sets `texts.value` to NULL, so
  the text follows the code again.
- Self-hosted sites with several instances need a shared Next cache handler, as for any
  `revalidateTag`; one instance (Railway's default) or Vercel works as is.

## Sync (Phase 5)

- With `STILUS_DATABASE_URL`, `stilus sync` applies pending migrations and then registers the keys
  in one transaction (`LOCK TABLE` in share row exclusive mode, so concurrent CI jobs queue). One
  command in CI is enough.
- Same rules as the panel: new keys created, metadata refreshed, edited values kept, missing keys
  orphaned (`orphaned_at`) and brought back with their value when they return. Orphans are not
  read by the site.
- `texts.page` defaults to the first segment of the key; the site's menu groups texts by it.
- The CLI never revalidates the running site: keys only change with code, which means a new build.

## Environment

- New: `STILUS_DATABASE_URL`, `STILUS_SECRET` (at least 32 random bytes, encrypts two-factor
  secrets).
- Dropped once the panel is gone: `STILUS_API_URL`, `STILUS_SITE_ID`, `STILUS_SITE_KEY`,
  `STILUS_REVALIDATE_SECRET`.

## Consequences

- If the database is down, pages keep the cached texts or the defaults from the code; they never
  fail to render.
- The database URL is a secret on the site's server. The store cannot import `server-only` (the CLI
  runs it in plain Node, where that package throws), so the SDK's server entry imports it and a
  test checks that the store never reaches the browser bundle.
- There is no central view of all sites. A read-only dashboard over several databases can be added
  later without keeping any data.
