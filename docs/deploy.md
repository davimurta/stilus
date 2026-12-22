# Deploy

Two setups are documented: **Railway** (panel, Postgres and sites in one place) and
**Vercel + Neon**. Sites must run Next.js with a server; `output: "export"` does not work, because
Stilus needs ISR and route handlers.

## Railway

### Panel and database

1. New project → **Add PostgreSQL**.
2. **New service → GitHub repo** (this repository), branch `main`. Settings:
   - Root directory: repository root (the panel uses workspace packages).
   - Build command: `pnpm turbo run build --filter=panel`
   - Pre-deploy command: `pnpm --filter panel db:migrate`
   - Start command: `pnpm --filter panel start` (listens on Railway's `PORT`)
3. Variables of the panel service:

   | Name                 | Value                                            |
   | -------------------- | ------------------------------------------------ |
   | `DATABASE_URL`       | `${{Postgres.DATABASE_URL}}`                     |
   | `BETTER_AUTH_SECRET` | `openssl rand -base64 32`                        |
   | `BETTER_AUTH_URL`    | The panel's public URL (Railway domain or yours) |
   | `RESEND_API_KEY`     | Resend API key (password recovery e-mails)       |
   | `EMAIL_FROM`         | Sender, e.g. `Stilus <nao-responda@seudominio>`  |

4. Generate a domain, open `https://<panel>/entrar`, then create the first user and site
   (section "First user and site" below). Railway's Postgres has no public address by default,
   so run the admin commands inside the panel service with `railway ssh`:

   ```bash
   railway ssh keys add                 # once: register your SSH public key
   ssh-keyscan -t ed25519,rsa ssh.railway.com >> ~/.ssh/known_hosts   # once, if ssh asks
   railway ssh --service panel -- pnpm --filter panel admin create-user \
     --email voce@empresa.com --name "Seu nome"
   ```

   To keep printed secrets off the screen, redirect the output of `create-site` to a file
   (e.g. `| grep '^STILUS_' > .env.local` in the site's folder).

### Sites on Railway

A Next.js site runs with `next start` as usual. **Keep one replica** (the default): the ISR cache
lives on the instance, and the revalidation webhook reaches only one replica. With more replicas,
the others would show the old text until the 1-hour safety net, unless a shared cache handler is
configured.

## Vercel + Neon

### 1. Database (Neon)

1. Create a Neon project (region close to the panel, e.g. `aws-sa-east-1`).
2. Copy the **pooled** connection string (host contains `-pooler`). The client uses
   `prepare: false`, so it works behind the pooler.
3. Apply the migrations from your machine:

   ```bash
   DATABASE_URL="postgres://…-pooler…/neondb?sslmode=require" pnpm --filter panel db:migrate
   ```

   Or add `DATABASE_URL` as a GitHub Actions secret: the **Migrate** workflow applies migrations
   on every push to `main` (and can be run by hand). On Railway the pre-deploy command does it.

### 2. Panel (Vercel)

1. Import the repository in Vercel. **Root Directory**: `apps/panel`. Framework: Next.js.
   Vercel detects the pnpm workspace and builds the workspace packages the panel uses.
2. Environment variables (Production):

   | Name                 | Value                                            |
   | -------------------- | ------------------------------------------------ |
   | `DATABASE_URL`       | Neon pooled connection string                    |
   | `BETTER_AUTH_SECRET` | `openssl rand -base64 32`                        |
   | `BETTER_AUTH_URL`    | The panel URL, e.g. `https://stilus.example.com` |

3. Deploy, then open `https://<panel>/entrar`.

Do not point preview deployments at the production database.

## First user and site

From your machine, with the production `DATABASE_URL`:

```bash
export DATABASE_URL="postgres://…"
pnpm --filter panel admin create-user --email voce@empresa.com --name "Seu nome"
pnpm --filter panel admin create-site --name "Meu site" --domain meusite.com.br \
  --revalidate-url https://meusite.com.br/api/stilus/revalidate --owner voce@empresa.com
pnpm --filter panel admin create-user --email editor@empresa.com --name "Editor"
pnpm --filter panel admin grant --email editor@empresa.com --site <siteId> --role editor
```

Passwords and the site settings are printed once. Store them in a password manager.

Then make yourself a platform admin, so the rest (sites, users, access, key rotation) is done in
the panel at `/admin`:

```bash
pnpm --filter panel admin promote --email voce@empresa.com
```

## Each site

1. `pnpm add @davimurta/stilus-next`, `pnpm add -D @davimurta/stilus` and `pnpm exec stilus init` (route, `/editar`, `.env.example`).
2. Add `<StilusLoader />` to the root layout and mark texts with `<Text>` / `t()`.
3. Set on the host (server-only, never `NEXT_PUBLIC_`):
   `STILUS_SITE_ID`, `STILUS_API_URL` (panel URL), `STILUS_SITE_KEY`, `STILUS_REVALIDATE_SECRET`.
4. Sync keys before each build, e.g. in CI:

   ```yaml
   - run: pnpm exec stilus sync
     env:
       STILUS_SITE_ID: ${{ secrets.STILUS_SITE_ID }}
       STILUS_API_URL: ${{ secrets.STILUS_API_URL }}
       STILUS_SITE_KEY: ${{ secrets.STILUS_SITE_KEY }}
   ```

5. Check: edit a text at `https://<site>/editar`, then view the page source.

## Background revalidation retries

If a site does not answer the revalidation webhook, the panel retries in the background (30 s
doubling up to 1 hour, 10 attempts).

- **Railway / any `next start` server**: nothing to do. A worker in the panel process runs the due
  retries every 30 seconds.
- **Vercel (serverless)**: set `CRON_SECRET` (`openssl rand -base64 32`) on the panel and call
  `https://<panel>/api/v1/cron/revalidations` every few minutes with
  `Authorization: Bearer <CRON_SECRET>`. Vercel Cron sends that header itself (sub-daily schedules
  need a paid plan); otherwise use any external scheduler, e.g. a GitHub Actions `schedule`.

## E-mail (password recovery)

The panel sends "forgot password" e-mails through [Resend](https://resend.com):

1. Create a Resend account and an API key with sending access.
2. Verify your domain in Resend (DNS records), so e-mails can go to anyone. Before that, Resend's
   test sender `onboarding@resend.dev` only delivers to your own address.
3. Set `RESEND_API_KEY` and `EMAIL_FROM` on the panel. `BETTER_AUTH_URL` must be the public panel
   URL: the link in the e-mail points to `<BETTER_AUTH_URL>/redefinir-senha`.

Without `RESEND_API_KEY` nothing is sent (a warning is logged) and the page answers as usual.

## Rotating secrets

- Site API key: `pnpm --filter panel admin rotate-site-key --site <id>`, then update
  `STILUS_SITE_KEY` on the site and in CI.
- `BETTER_AUTH_SECRET`: changing it signs everyone out.

## Publishing the packages

`@davimurta/stilus-next`, `@davimurta/stilus` (CLI) and `@davimurta/stilus-shared` share one
version and are published by the **Release** workflow (`.github/workflows/release.yml`) when a
`v*` tag is pushed. It uses npm trusted publishing: no npm token is stored anywhere, and each
version gets a provenance statement linking it to the commit that built it.

### One-time setup on npmjs.com

For each of the four packages (`@davimurta/stilus-store` is new in 0.3.0): **Settings → Trusted publishing → GitHub Actions**, with
organization or user `davimurta`, repository `stilus`, workflow filename `release.yml`
(environment empty). Then, under **Publishing access**, choose "Require two-factor
authentication and disallow tokens" so only the workflow can publish.

### Releasing a version

1. On `develop`: bump `version` in the four `packages/*/package.json` to the same number and add
   an entry to `CHANGELOG.md`. Commit as `chore(release): x.y.z`.
2. Merge into `main`, then tag that commit and push the tag:

   ```bash
   git tag -a vx.y.z -m "vx.y.z" && git push origin vx.y.z
   ```

3. The workflow checks that the tag matches the versions, runs lint, typecheck, unit tests and
   the build, packs (replacing `workspace:*` with real versions) and publishes `shared`, then the
   CLI, then the SDK. A version already on npm is skipped, so a failed run can be re-run.
