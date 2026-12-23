# Deploy

Each site deploys as a normal Next.js app with a server (`next start`, Vercel, Railway…);
`output: "export"` does not work, because Stilus needs ISR and route handlers. Stilus adds two
things: a Postgres for the site and `stilus sync` before the build.

## 1. The site's database

Any Postgres 14+ works. Stilus only uses the `stilus` schema, so the site's existing database can
be reused.

- **Neon** (good with Vercel): create a project in a region close to the site (e.g.
  `aws-sa-east-1`) and copy the **pooled** connection string (host contains `-pooler`).
- **Supabase**: Project Settings → Database → connection string, **transaction pooler** (port 6543) for serverless hosts.
- **Railway**: **Add PostgreSQL** in the site's project and reference it as
  `${{Postgres.DATABASE_URL}}`. Railway's Postgres has no public address by default: run the CLI
  inside the site's service with `railway ssh`, or enable the TCP proxy while you need it.

The client uses `prepare: false` and at most 5 connections per process, so poolers work.

## 2. Variables

Set on the host (server-only, never `NEXT_PUBLIC_`), and in CI for `stilus sync`:

| Name                  | Value                                                   |
| --------------------- | ------------------------------------------------------- |
| `STILUS_DATABASE_URL` | The connection string above                             |
| `STILUS_SECRET`       | `openssl rand -base64 32`, only on the site (not in CI) |

Keep `STILUS_SECRET` in a password manager: losing it means every editor sets up two factors
again (texts are not affected). Do not point preview deployments at the production database.

## 3. Sync before each build

`stilus sync` creates or updates the tables and registers the keys. Run it before `next build`,
in CI or as part of the build command:

```yaml
- run: pnpm exec stilus sync
  env:
    STILUS_DATABASE_URL: ${{ secrets.STILUS_DATABASE_URL }}
```

On Vercel or Railway the build command can be `pnpm exec stilus sync && pnpm build`. It runs in
one transaction and concurrent runs queue, so parallel builds are safe.

## 4. The first owner

From your machine (or `railway ssh`), with the production URL in the environment:

```bash
STILUS_DATABASE_URL="postgres://…" pnpm exec stilus editor add --email voce@empresa.com --role owner
```

The temporary password is printed once: send it privately. At the first login the owner sets a
new password and an authenticator app and saves the recovery codes; from then on, editors are
invited from the site's menu. Lost access: [recovering access](recovery.md).

## 5. Check

Log in at `https://<site>/editar`, edit a text, then view the page source (the text is in the
HTML) and the menu's **Atividade** tab.

## Hosting notes

- **Vercel**: nothing else. A save revalidates the cache for every region.
- **Railway / any `next start` server**: keep **one replica** (the default). The ISR cache lives
  on the instance and a save revalidates the instance it reaches; more replicas need a shared
  cache handler.
- **Backups**: the texts are the client's content. Use the provider's backups (Neon and Supabase
  keep point-in-time history on paid plans; `pg_dump --schema=stilus` works anywhere).

## Moving a site from the central panel (0.2)

With the old `STILUS_API_URL`, `STILUS_SITE_ID` and `STILUS_SITE_KEY` still in the environment and
the new `STILUS_DATABASE_URL`:

```bash
pnpm exec stilus import
```

It creates the tables, registers the keys from the code and copies the panel's edited texts.
Editors are not copied: add them with `stilus editor add`. Then switch `app/editar/page.tsx` to
`<LoginForm />`, set `STILUS_SECRET`, deploy, and remove `STILUS_API_URL`, `STILUS_SITE_ID`,
`STILUS_SITE_KEY` and `STILUS_REVALIDATE_SECRET`. The panel's own deploy guide is in this file at
the `v0.2.0` tag.

## Publishing the packages

`@davimurta/stilus-next`, `@davimurta/stilus` (CLI), `@davimurta/stilus-store` and
`@davimurta/stilus-shared` share one version and are published by the **Release** workflow (`.github/workflows/release.yml`) when a
`v*` tag is pushed. It uses npm trusted publishing: no npm token is stored anywhere, and each
version gets a provenance statement linking it to the commit that built it.

### One-time setup on npmjs.com

For each of the four packages: **Settings → Trusted publishing → GitHub Actions**, with
organization or user `davimurta`, repository `stilus`, workflow filename `release.yml`
(environment empty). Then, under **Publishing access**, choose "Require two-factor
authentication and disallow tokens" so only the workflow can publish.

A package that is not on npm yet (`@davimurta/stilus-store` before 0.3.0) has no settings page:
publish its first version by hand from `packages/store` (`pnpm pack`, then
`npm publish <file>.tgz --access public` with a granular token or `npm login`), then set up
trusted publishing as above. Later versions come from the workflow.

### Releasing a version

1. On `develop`: bump `version` in the four `packages/*/package.json` to the same number and add
   an entry to `CHANGELOG.md`. Commit as `chore(release): x.y.z`.
2. Merge into `main`, then tag that commit and push the tag:

   ```bash
   git tag -a vx.y.z -m "vx.y.z" && git push origin vx.y.z
   ```

3. The workflow checks that the tag matches the versions, runs lint, typecheck, unit tests and
   the build, packs (replacing `workspace:*` with real versions) and publishes `shared`, then
   `store`, then the CLI, then the SDK. A version already on npm is skipped, so a failed run can be re-run.
