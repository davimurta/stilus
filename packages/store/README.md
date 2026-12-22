# @davimurta/stilus-store

Internal package: schema, migrations and queries for the Stilus tables in the site's **own
Postgres** (see [decision 0012](../../docs/decisions/0012-texts-in-the-site-database.md)). Used by
the SDK and the CLI; sites do not import it directly.

## Database

- Every table lives in the `stilus` schema, so a database the site already uses can be shared
  without clashing with its tables.
- Point `STILUS_DATABASE_URL` at it. On serverless hosts use the pooled URL (Neon, Supabase):
  prepared statements are off, so transaction-mode poolers work.

## Migrations

```bash
stilus migrate   # creates or updates the stilus schema; safe to run on every deploy
```

Migrations run in one transaction under an advisory lock, so several instances starting together
apply them once. A database migrated by a newer version is refused until the packages are updated.

```ts
import { createClient, migrate } from "@davimurta/stilus-store";

const sql = createClient(process.env.STILUS_DATABASE_URL!, { max: 1 });
await migrate(sql); // ids of the migrations applied
await sql.end();
```
