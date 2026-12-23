# Stilus

[![CI](https://github.com/davimurta/stilus/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/davimurta/stilus/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@davimurta/stilus-next?label=%40davimurta%2Fstilus-next)](https://www.npmjs.com/package/@davimurta/stilus-next)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Inline text editing for Next.js sites, without redeploys.**

Editors open the published site, click a text, change it and press Enter. The page regenerates in
seconds. Developers keep the site as it is: texts stay in the code as defaults, and the site keeps
working (with those defaults) even if Stilus is down.

- [How it works](#how-it-works)
- [Features](#features)
- [Packages](#packages)
- [Quick start: add Stilus to a site](#quick-start-add-stilus-to-a-site)
- [Marking texts](#marking-texts)
- [Editing](#editing)
- [The panel](#the-panel)
- [CLI](#cli)
- [Configuration](#configuration)
- [Deploy](#deploy)
- [Security](#security)
- [Requirements and limits](#requirements-and-limits)
- [Development](#development)
- [Releases](#releases)
- [Documentation](#documentation)

## How it works

```
                 ┌──────────────── Stilus panel (central service) ────────────────┐
                 │  REST API /api/v1 · admin panel · Postgres (texts, versions)    │
                 └───────▲───────────────────▲──────────────────────┬──────────────┘
          GET texts      │      save / undo  │                      │ signed webhook
          (site API key) │  (editor session) │                      │ (HMAC, 5 min window)
                 ┌───────┴───────────────────┴──────────────────────▼──────────────┐
                 │  Your Next.js site + @davimurta/stilus-next                      │
                 │  <Text> renders the stored value (ISR, cache tag per site)       │
                 │  /api/stilus/* relays login, save, undo and receives the webhook │
                 └──────────────────────────────────────────────────────────────────┘
```

1. A developer marks texts in the site with `<Text k="home.hero.title">Default</Text>`.
2. `stilus sync` reads the code and registers the keys (and their default texts) on the panel.
3. When a page renders, the SDK fetches the site's texts in one cached request (ISR, tag
   `stilus:<siteId>`) and shows the stored value, or the default when there is none.
4. An editor logs in at `https://<site>/editar`. The site shows a small toolbar; texts become
   clickable.
5. On save, the panel stores a new version and calls the site's webhook, which revalidates the
   cache tag. The page reloads with the new text.

Visitors never download the editor: it is loaded only when the editor cookie is present.

## Features

- **Inline editor** on the live site: click, type, Enter to save, Esc to cancel, Shift+Enter for a
  line break, undo per browser tab, works on links and buttons without navigating.
- **Fast and static-friendly**: one request per render pass for all texts, cached by Next with ISR;
  pages stay static. A site that does not answer the update webhook is retried in the background
  (with backoff), and a 1-hour safety net covers the rest.
- **Always renders**: network errors, timeouts (5 s) or a missing configuration fall back to the
  default texts in the code.
- **Versions and history** for every text, with author and date; restore any version.
- **Panel** to search and edit texts, filter by page and status, see orphan and new keys, and
  re-send a revalidation.
- **CLI** to set up a site (`stilus init`), list texts (`stilus scan`) and register keys
  (`stilus sync`). Reads the TypeScript AST, including texts kept in `as const` constant files.
- **Secure by default**: argon2id passwords, httpOnly session cookie, Origin checks, signed
  webhooks, hashed site keys, login rate limiting, plain-text rendering only.

## Packages

| Package                                                  | What it is                                                         |
| -------------------------------------------------------- | ------------------------------------------------------------------ |
| [`@davimurta/stilus-next`](packages/next/README.md)      | SDK for Next.js: `<Text>`, `t()`, route handlers, loader, login    |
| [`@davimurta/stilus`](packages/cli/README.md)            | CLI (`stilus`): `init`, `scan`, `sync`                             |
| [`@davimurta/stilus-shared`](packages/shared)            | Internal schemas shared by the SDK, the CLI and the panel          |
| [`@davimurta/stilus-store`](packages/store/README.md)    | Internal: tables and migrations in the site's own Postgres         |
| [`apps/panel`](apps/panel/README.md) (not published)     | Central service: REST API, admin panel, admin commands, migrations |
| [`apps/example-site`](apps/example-site) (not published) | Next.js site used to develop and test the SDK end to end           |

The four npm packages share one version number. See [CHANGELOG.md](CHANGELOG.md).

## Quick start: add Stilus to a site

You need a running panel (see [Deploy](#deploy)) and a site created on it, which gives you
`STILUS_SITE_ID`, `STILUS_SITE_KEY` and `STILUS_REVALIDATE_SECRET`.

**1. Install**

```bash
pnpm add @davimurta/stilus-next
pnpm add -D @davimurta/stilus
```

**2. Generate the route, the login page and `.env.example`**

```bash
pnpm exec stilus init
```

This creates (never overwriting a file):

- `app/api/stilus/[...stilus]/route.ts`: login, logout, save, undo and the revalidation webhook
- `app/editar/page.tsx`: the editors' login page
- `.env.example`: the `STILUS_*` settings

**3. Add the loader to the root layout** (renders nothing for visitors)

```tsx
import { StilusLoader } from "@davimurta/stilus-next/loader";

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR">
      <body>
        {children}
        <StilusLoader />
      </body>
    </html>
  );
}
```

**4. Configure** (server-only variables, in `.env.local` and on your host)

```bash
STILUS_SITE_ID=<site uuid>
STILUS_API_URL=https://your-panel.example.com
STILUS_SITE_KEY=<site API key>
STILUS_REVALIDATE_SECRET=<revalidate secret>
```

**5. Mark texts** (see the next section), then register them:

```bash
pnpm exec stilus sync
```

**6. Deploy the site and try it**: open `https://<site>/editar`, log in, go back to a page, turn
editing on and click a text.

## Marking texts

Only marked texts are editable. A mark is a key (its name on the panel) plus the default text,
which stays in the code.

```tsx
import { Text, t } from "@davimurta/stilus-next";

// Renders <span data-stilus-key="home.hero.title">…</span>
<Text k="home.hero.title" description="Main title">Welcome</Text>

// Any element or component; other props are forwarded
<Text as="h1" k="home.hero.title">Welcome</Text>
<Text as={Link} href="/contato" className="button" k="home.hero.cta">Contact us</Text>

// Texts that accept line breaks, and a character limit (live counter in the editor)
<Text as="p" multiline maxLength={500} k="about.body">First line</Text>

// Outside JSX: metadata, alt, placeholder
export async function generateMetadata() {
  return { title: await t("home.meta.title", "Default title", { maxLength: 60 }) };
}
```

**Texts kept in constant files** work as they are, if the object is `as const`:

```tsx
// constants/home.ts
export const heroContent = { title: "CADA QUILÔMETRO", description: "…" } as const;

// HeroSection.tsx: your own Text component stays, Stilus' one is imported with an alias
import { Text as StilusText } from "@davimurta/stilus-next";

<Text variant="h1">
  <StilusText k="home.hero.title">{heroContent.title}</StilusText>
</Text>;
```

**Lists** rendered with `.map()` over an `as const` list get one key per item:

```tsx
{
  aboutContent.paragraphs.map((paragraph, i) => (
    <Text key={paragraph} k={`home.about.paragraph-${i + 1}`}>
      {paragraph}
    </Text>
  ));
}
// home.about.paragraph-1, home.about.paragraph-2, …
```

Rules:

- Keys are lowercase segments separated by dots: `home.hero.title`, `about.team.member-1`. The first
  segment is the page shown on the panel.
- `k` and `description` must be string literals. The default text must be plain text or a constant
  whose type is one string. Anything else is an error with file and line, and `sync` sends nothing.
- `<Text>` is a Server Component. For Client Components, get the text on the server with
  `await editableText("home.faq.q1", "Default", { maxLength: 120 })` and render it on the client
  with `<EditableText text={question} />` (from `@davimurta/stilus-next/client`): it stays
  clickable in edit mode.
- Values are rendered as plain text (React escapes them); line breaks become `<br>`.

## Editing

1. Open `https://<site>/editar` and log in with your panel account. You must be an editor or admin
   of that site.
2. A fixed toolbar appears on every page: editing on/off, status, undo, exit.
3. With editing on, editable texts are outlined on hover. Click one to edit it in place.
4. **Enter** (or leaving the field) saves, **Shift+Enter** adds a line break (multiline texts only),
   **Esc** cancels. Pasted content becomes plain text.
5. After a save the page reloads with the new text. **Undo** walks back the texts saved in this tab.

Errors (for example the character limit) are shown in the toolbar and the text stays in edit mode.

## The panel

The panel is the central service: it stores texts, versions and users, and it is where admins and
editors manage everything outside the page itself.

- `/entrar`: login.
- `/sites`: the sites you are a member of.
- `/sites/{id}`: the texts of a site, with search (key, text, description), page and status
  filters, and **Órfão** (key no longer in the code) and **Novo** (last 7 days) badges.
- `/sites/{id}/textos/{key}`: edit a text with a live character counter, see its history and
  restore any version.
- `/conta`: change your password. Forgot it? `/recuperar-senha` sends a one-time link by e-mail.
- When the last revalidation of a site failed, its pages show a **Revalidar agora** button.

Roles per site: **admin** and **editor** (both can edit texts). Sites and users are created with
the admin commands (`pnpm --filter panel admin …`): see the [panel README](apps/panel/README.md).

The REST API (`/api/v1`) is documented in the [panel README](apps/panel/README.md#api).

## CLI

```bash
stilus init [dir]            # add the route, the /editar page and .env.example
stilus scan [dir] [--json]   # list the texts found in the code
stilus sync [dir]            # scan, then register the keys on the panel
stilus migrate               # create or update the stilus tables in STILUS_DATABASE_URL
stilus editor add|reset|list # manage editors in the site's database (two factors required)
```

> **In progress (0.3.0):** texts and editors are moving from the central panel to each site's own
> Postgres ([decision 0012](docs/decisions/0012-texts-in-the-site-database.md)). `stilus migrate`
> creates those tables. With `STILUS_DATABASE_URL` and `STILUS_SECRET` set, `<Text>` and `t()`
> read from them, editors log in with two factors (`stilus editor add`) and save and undo
> straight into the site's database, and `stilus sync` registers the keys there (creating the
> tables first). A menu in the editor bar covers texts, history, the account and, for owners,
> editors and activity. What is left: the import from the panel and the release.

`sync` creates new keys with their default text, marks keys that left the code as orphan (kept
with their history), never overwrites edited values, and refuses an empty scan. Run it in CI
before the build. Details: [CLI README](packages/cli/README.md).

## Configuration

### Site (Next.js)

| Variable                   | Where    | Description                                  |
| -------------------------- | -------- | -------------------------------------------- |
| `STILUS_SITE_ID`           | site, CI | Site id (uuid), from `create-site`           |
| `STILUS_API_URL`           | site, CI | Panel URL, e.g. `https://stilus.example.com` |
| `STILUS_SITE_KEY`          | site, CI | Site API key (read texts, sync). Shown once  |
| `STILUS_REVALIDATE_SECRET` | site     | Verifies the webhook signature. Shown once   |

Never prefix them with `NEXT_PUBLIC_`. Without them the site builds and renders the defaults.

### Panel

| Variable             | Description                                               |
| -------------------- | --------------------------------------------------------- |
| `DATABASE_URL`       | Postgres connection string (pooled connections work)      |
| `BETTER_AUTH_SECRET` | Session signing secret (`openssl rand -base64 32`)        |
| `BETTER_AUTH_URL`    | Public URL of the panel                                   |
| `RESEND_API_KEY`     | Resend API key, for password recovery e-mails             |
| `EMAIL_FROM`         | Sender of those e-mails                                   |
| `CRON_SECRET`        | Serverless only: protects the background-retry cron route |

## Deploy

The panel is a Next.js app with Postgres. Two setups are documented in
[docs/deploy.md](docs/deploy.md):

- **Railway**: panel, Postgres and sites in one place (migrations run as a pre-deploy command).
- **Vercel + Neon**: panel on Vercel, Postgres on Neon (migrations from a GitHub Actions workflow).

The guide also covers creating the first user and site, setting up each site, CI sync and
rotating secrets.

## Security

- Passwords: argon2id. Sessions: Better Auth, 7 days. Accounts are created by an admin (no sign-up).
- Login: 5 failures per email in 15 minutes answer `429`, across instances.
- Password recovery: one-time link valid for 1 hour, same answer for unknown e-mails, 3 requests
  per e-mail in 15 minutes; a reset ends every session.
- The site keeps the editor session in an httpOnly cookie; a readable `stilus_edit=1` cookie only
  turns the UI on. Permission is always decided by the panel.
- Login, save, undo and logout on the site require a matching `Origin` (CSRF).
- The site API key is stored hashed, is never sent with editor requests and never reaches the
  browser.
- Webhooks are HMAC-SHA256 signed, with a 5-minute window and the site id checked.
- Texts are rendered as plain text only; `dangerouslySetInnerHTML` is never forwarded.
- The panel sends security headers (CSP frame-ancestors, nosniff, referrer policy, HSTS).

Found a vulnerability? Please open a private security advisory on GitHub instead of an issue.

## Requirements and limits

- **Next.js 16** with the App Router and React 19.
- The site must run with a server (`next start`, Vercel, Railway…). `output: "export"` is not
  supported: Stilus needs ISR and route handlers.
- Self-hosted sites with more than one instance need a shared cache handler, or one replica: the
  webhook revalidates the instance it reaches.
- Texts only (no images or rich text yet).

## Development

Requirements: Node.js 24 (`.nvmrc`), pnpm via Corepack (`corepack enable`), Docker.

```bash
pnpm install
pnpm db:up                                   # Postgres 17 on localhost:54329
cp apps/panel/.env.example apps/panel/.env
pnpm --filter panel db:migrate
pnpm --filter panel db:seed                  # dev admin user, example site and texts
pnpm --filter panel dev                      # panel on http://localhost:3200
pnpm --filter example-site dev               # example site on http://localhost:3100
```

### Repository layout

```
apps/
  panel/          Central service: REST API, admin panel, admin commands, Drizzle migrations
  example-site/   Next.js site used to develop and test the SDK
packages/
  next/           @davimurta/stilus-next: SDK
  cli/            @davimurta/stilus: CLI
  shared/         @davimurta/stilus-shared: shared schemas
  store/          @davimurta/stilus-store: tables and migrations in the site's own Postgres
docs/
  decisions/      Short architecture decision records
  deploy.md       Deploy guide
  roadmap.md      Next phases
e2e/              Playwright end-to-end tests
```

### Scripts

| Command          | What it does                                                        |
| ---------------- | ------------------------------------------------------------------- |
| `pnpm db:up`     | Starts Postgres 17 (docker compose, port 54329)                     |
| `pnpm lint`      | ESLint in every package and in the root files                       |
| `pnpm typecheck` | TypeScript in every package and in the root files                   |
| `pnpm test`      | Vitest: unit tests and panel integration tests (real Postgres)      |
| `pnpm build`     | Builds every package and app                                        |
| `pnpm test:e2e`  | Playwright: panel + example site builds (needs `db:up` and `build`) |
| `pnpm check`     | Format check, lint, typecheck, test, build and e2e, in order (CI)   |

The first e2e run needs a browser: `pnpm exec playwright install chromium`.

### Conventions

- Work in small vertical slices. A feature is done with tests, an updated package README, and
  lint, typecheck, tests and build passing.
- Bug fixes start with a failing test. Tests are never skipped or weakened.
- [Conventional Commits](https://www.conventionalcommits.org) in English. Work goes to `develop`;
  `main` receives merges and releases.
- Decisions that shape the code get a short record in [docs/decisions](docs/decisions).

## Releases

Bump the four package versions on `develop`, update `CHANGELOG.md`, merge into `main` and push a
`vX.Y.Z` tag. The **Release** workflow checks, builds and publishes to npm with trusted publishing
and provenance (no npm token). Full steps: [docs/deploy.md](docs/deploy.md#publishing-the-packages).

## Documentation

- [SDK README](packages/next/README.md): setup, `<Text>`, `t()`, fetching, route handlers, overlay
- [CLI README](packages/cli/README.md): init, scan, sync
- [Panel README](apps/panel/README.md): admin commands, panel pages, REST API, database
- [Deploy guide](docs/deploy.md)
- [Recovering access](docs/recovery.md): forgotten passwords, lost phones, lost owners
- [Decision records](docs/decisions)
- [Roadmap](docs/roadmap.md)
- [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE) © Davi Murta
