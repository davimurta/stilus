# Stilus

[![CI](https://github.com/davimurta/stilus/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/davimurta/stilus/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@davimurta/stilus-next?label=%40davimurta%2Fstilus-next)](https://www.npmjs.com/package/@davimurta/stilus-next)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

**Inline text editing for Next.js sites, without redeploys.**

Editors open the published site, click a text, change it and press Enter. The page regenerates in
seconds. Developers keep the site as it is: texts stay in the code as defaults, and the site keeps
working (with those defaults) even if its database is down.

Each site keeps its texts and editors in **its own Postgres**: there is no central service to run,
pay for or trust with every client's data.

- [How it works](#how-it-works)
- [Features](#features)
- [Packages](#packages)
- [Quick start: add Stilus to a site](#quick-start-add-stilus-to-a-site)
- [Marking texts](#marking-texts)
- [Editing](#editing)
- [The menu](#the-menu)
- [CLI](#cli)
- [Configuration](#configuration)
- [Deploy](#deploy)
- [Moving from the central panel (0.2)](#moving-from-the-central-panel-02)
- [Security](#security)
- [Requirements and limits](#requirements-and-limits)
- [Development](#development)
- [Releases](#releases)
- [Documentation](#documentation)

## How it works

```
   ┌──────────────── Your Next.js site + @davimurta/stilus-next ────────────────┐
   │  <Text> renders the stored value (ISR, cache tag stilus:texts)              │
   │  /api/stilus/* : two-factor login, save, undo, menu; revalidates in-process │
   └───────────────────────────────┬─────────────────────────────────────────────┘
                                   │ server only (STILUS_DATABASE_URL)
   ┌───────────────────────────────▼─────────────────────────────────────────────┐
   │  The site's own Postgres, schema "stilus": texts, versions, editors,        │
   │  sessions, activity (Neon, Supabase, Railway… a free plan is enough)        │
   └─────────────────────────────────────────────────────────────────────────────┘
```

1. A developer marks texts in the site with `<Text k="home.hero.title">Default</Text>`.
2. `stilus sync` (locally or in CI) creates the tables and registers the keys with their default
   texts in the site's database.
3. When a page renders, the SDK reads the edited texts in one cached query (ISR, tag
   `stilus:texts`) and shows the stored value, or the default when there is none.
4. An editor logs in at `https://<site>/editar` with a password and an authenticator app. The
   site shows a small toolbar; texts become clickable.
5. On save, the site stores a new version and revalidates the cache tag in the same request. The
   page reloads with the new text.

Visitors never download the editor: it is loaded only when the editor cookie is present.

## Features

- **Inline editor** on the live site: click, type, Enter to save, Esc to cancel, Shift+Enter for a
  line break, undo per browser tab, works on links and buttons without navigating.
- **Menu** in the editor bar: every text (also metadata and texts not on screen) with search,
  history and restore; the editor's account; editors and activity for owners.
- **Fast and static-friendly**: one query per render pass for all texts, cached by Next with ISR;
  pages stay static.
- **Always renders**: database errors, timeouts (5 s) or a missing configuration fall back to the
  default texts in the code.
- **Two factors, always**: scrypt passwords, mandatory authenticator app, recovery codes, locks
  per email and IP, strict session cookies. See [Security](#security).
- **CLI** to set up a site (`stilus init`), list texts (`stilus scan`), register keys
  (`stilus sync`) and manage editors (`stilus editor`). Reads the TypeScript AST, including texts
  kept in `as const` constant files.

## Packages

| Package                                                  | What it is                                                      |
| -------------------------------------------------------- | --------------------------------------------------------------- |
| [`@davimurta/stilus-next`](packages/next/README.md)      | SDK for Next.js: `<Text>`, `t()`, route handlers, loader, login |
| [`@davimurta/stilus`](packages/cli/README.md)            | CLI (`stilus`): `init`, `scan`, `sync`, `editor`, `import`      |
| [`@davimurta/stilus-store`](packages/store/README.md)    | Internal: tables, migrations and queries in the site's Postgres |
| [`@davimurta/stilus-shared`](packages/shared)            | Internal schemas shared by the SDK and the CLI                  |
| [`apps/panel`](apps/panel/README.md) (not published)     | The 0.2 central service, kept only until sites have moved       |
| [`apps/example-site`](apps/example-site) (not published) | Next.js site used to develop and test the SDK end to end        |

The four npm packages share one version number. See [CHANGELOG.md](CHANGELOG.md).

## Quick start: add Stilus to a site

You need a Postgres for the site (a free Neon or Supabase plan is enough; an existing database of
the site works too, Stilus only uses the `stilus` schema).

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

- `app/api/stilus/[...stilus]/route.ts`: login, logout, save, undo and the menu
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
STILUS_DATABASE_URL=postgres://user:password@host/db   # pooled URL on serverless hosts
STILUS_SECRET=<openssl rand -base64 32>
```

**5. Mark texts** (see the next section), then create the tables and register them:

```bash
pnpm exec stilus sync
```

**6. Create the owner** (prints a temporary password once):

```bash
pnpm exec stilus editor add --email you@example.com --role owner
```

**7. Deploy the site and try it**: open `https://<site>/editar`, log in, set a new password and
the authenticator app, save the recovery codes, go back to a page, turn editing on and click a
text.

## Marking texts

Only marked texts are editable. A mark is a key (its name in the menu) plus the default text,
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
  segment groups the texts in the menu.
- `k` and `description` must be string literals. The default text must be plain text or a constant
  whose type is one string. Anything else is an error with file and line, and `sync` sends nothing.
- `<Text>` is a Server Component. For Client Components, get the text on the server with
  `await editableText("home.faq.q1", "Default", { maxLength: 120 })` and render it on the client
  with `<EditableText text={question} />` (from `@davimurta/stilus-next/client`): it stays
  clickable in edit mode.
- Values are rendered as plain text (React escapes them); line breaks become `<br>`.

## Editing

1. Open `https://<site>/editar` and log in with your email, password and the code from your
   authenticator app. The first login also sets a new password and the app, and shows 10
   recovery codes once.
2. A fixed toolbar appears on every page: menu, editing on/off, status, undo, exit.
3. With editing on, editable texts are outlined on hover. Click one to edit it in place.
4. **Enter** (or leaving the field) saves, **Shift+Enter** adds a line break (multiline texts only),
   **Esc** cancels. Pasted content becomes plain text.
5. After a save the page reloads with the new text. **Undo** walks back the texts saved in this tab.

Errors (for example the character limit) are shown in the toolbar and the text stays in edit mode.

## The menu

**☰ Menu** in the toolbar opens a drawer (isolated from the site's CSS):

- **Textos**: every editable text grouped by page, with search that ignores accents, including the
  ones not on screen (page titles, closed FAQ answers). Each one has its history, with author and
  date, and any version can be restored.
- **Minha conta**: the previous login and its IP, the recovery codes left, changing the password,
  new recovery codes and changing the authenticator app (lost or new phone).
- **Editores** (owners): invite editors (temporary password shown once), new temporary password,
  reset two factors, unlock, disable.
- **Atividade** (owners): the last 50 logins, failures, edits and access changes.

Sensitive actions ask for the password again. Roles are **owner** and **editor**. Lost access:
see [recovering access](docs/recovery.md).

## CLI

```bash
stilus init [dir]            # add the route, the /editar page and .env.example
stilus scan [dir] [--json]   # list the texts found in the code
stilus sync [dir]            # create or update the tables, then register the keys
stilus migrate               # only create or update the tables
stilus editor add|reset|list # manage editors (temporary passwords, shown once)
stilus import [dir]          # move a site from the 0.2 central panel
```

`sync` creates new keys with their default text, marks keys that left the code as orphan (kept
with their history), never overwrites edited values, and refuses an empty scan. Run it in CI
before the build. Commands that touch the database read `STILUS_DATABASE_URL` and never print it.
Details: [CLI README](packages/cli/README.md).

## Configuration

| Variable              | Where    | Description                                                             |
| --------------------- | -------- | ----------------------------------------------------------------------- |
| `STILUS_DATABASE_URL` | site, CI | The site's Postgres. Pooled URL on serverless hosts (`prepare: false`)  |
| `STILUS_SECRET`       | site     | At least 32 random characters; encrypts the authenticator keys. Keep it |

Never prefix them with `NEXT_PUBLIC_`. Without them the site builds and renders the defaults.
Losing `STILUS_SECRET` does not touch the texts, but every editor sets up two factors again.

## Deploy

The site deploys as before; it only needs the two variables and `stilus sync` before the build.
[docs/deploy.md](docs/deploy.md) covers Vercel + Neon, Railway, Supabase, the first owner,
backups and secrets.

## Moving from the central panel (0.2)

Up to 0.2 every site read its texts from a central panel. To move a site:

1. Create its Postgres and set `STILUS_DATABASE_URL` and `STILUS_SECRET`, keeping the old
   `STILUS_API_URL`, `STILUS_SITE_ID` and `STILUS_SITE_KEY` for now.
2. Run `pnpm exec stilus import`: it creates the tables, registers the keys from the code and
   copies the texts edited on the panel (each one undoable back to the code's default). It can run
   again safely; texts already edited in the site are kept.
3. Add the editors with `stilus editor add` (they set up two factors at their first login), and
   change `app/editar/page.tsx` to `<LoginForm />` (or run `stilus init` on a copy to see it).
4. Deploy, check the texts, then remove the four old panel variables.

The panel itself (`apps/panel`) is frozen and will be removed once its sites have moved.

## Security

Details and threats considered: [decision 0013](docs/decisions/0013-editor-login-security.md).

- Passwords: scrypt (N=2^17), 12 to 128 characters. New editors get a temporary password.
- Two factors are mandatory: TOTP authenticator app (a code is never accepted twice) and 10
  single-use recovery codes, stored hashed. Authenticator keys are encrypted with `STILUS_SECRET`.
- Locks: 5 failures per email lock it for 15 minutes, doubling up to 24 hours; 30 per IP. Unknown
  emails answer the same, take the same time and are locked the same way.
- Sessions: random token in a `__Host-` cookie (`HttpOnly`, `Secure`, `SameSite=Strict`), only
  its hash stored, 2 hours idle and 24 hours at most.
- Every route accepts only `POST` with JSON and the site's own `Origin` (CSRF); answers are
  `no-store`. Sensitive menu actions ask for the password again.
- Texts are rendered as plain text only; `dangerouslySetInnerHTML` is never forwarded.
- The database URL stays on the server; a test checks that the store never reaches the browser.

Found a vulnerability? Please open a private security advisory on GitHub instead of an issue.

## Requirements and limits

- **Next.js 16** with the App Router and React 19.
- The site must run with a server (`next start`, Vercel, Railway…). `output: "export"` is not
  supported: Stilus needs ISR and route handlers.
- Postgres only.
- Self-hosted sites with more than one instance need a shared cache handler, or one replica: a
  save revalidates the instance it reaches. Vercel and a single Railway instance work as they are.
- Texts only (no images or rich text yet).

## Development

Requirements: Node.js 24 (`.nvmrc`), pnpm via Corepack (`corepack enable`), Docker.

```bash
pnpm install
pnpm db:up                                   # Postgres 17 on localhost:54329
pnpm --filter example-site dev               # example site on http://localhost:3100
```

To edit the example site locally, see [its README](apps/example-site/README.md).

### Repository layout

```
apps/
  panel/          The 0.2 central service (frozen, removed once sites have moved)
  example-site/   Next.js site used to develop and test the SDK
packages/
  next/           @davimurta/stilus-next: SDK
  cli/            @davimurta/stilus: CLI
  store/          @davimurta/stilus-store: tables, migrations and queries in the site's Postgres
  shared/         @davimurta/stilus-shared: shared schemas
docs/
  decisions/      Short architecture decision records
  deploy.md       Deploy guide
  recovery.md     Recovering editors' access
  roadmap.md      Next phases
e2e/              Playwright end-to-end tests
```

### Scripts

| Command          | What it does                                                      |
| ---------------- | ----------------------------------------------------------------- |
| `pnpm db:up`     | Starts Postgres 17 (docker compose, port 54329)                   |
| `pnpm lint`      | ESLint in every package and in the root files                     |
| `pnpm typecheck` | TypeScript in every package and in the root files                 |
| `pnpm test`      | Vitest: unit and integration tests (real Postgres)                |
| `pnpm build`     | Builds every package and app                                      |
| `pnpm test:e2e`  | Playwright: example site builds (needs `db:up` and `build`)       |
| `pnpm check`     | Format check, lint, typecheck, test, build and e2e, in order (CI) |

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
- [CLI README](packages/cli/README.md): init, scan, sync, editor, import
- [Store README](packages/store/README.md): tables and migrations
- [Deploy guide](docs/deploy.md)
- [Recovering access](docs/recovery.md): forgotten passwords, lost phones, lost owners
- [Decision records](docs/decisions)
- [Roadmap](docs/roadmap.md)
- [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE) © Davi Murta
