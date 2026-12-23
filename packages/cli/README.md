# @davimurta/stilus (CLI)

Install with `pnpm add -D @davimurta/stilus`; the command is `stilus`.

Finds the editable texts of a Next.js site, registers them in the site's own database and manages
its editors.

```bash
stilus init [dir]            # add the route, the /editar page and .env.example
stilus scan [dir] [--json]   # list the texts found in the code
stilus sync [dir]            # create or update the tables, then register the keys
stilus migrate               # only create or update the stilus tables
stilus import [dir]          # move a site from the 0.2 central panel
stilus editor add --email <email> [--role owner|editor]
stilus editor reset --email <email> [--two-factor]
stilus editor list
```

`dir` defaults to the current directory. `node_modules`, build output (`.next`, `dist`, `build`,
`out`) and hidden folders are skipped.

## Editors (site database)

`stilus editor` manages who can edit, in the site's own database (`STILUS_DATABASE_URL`):

- `add` creates an editor and prints a **temporary password, shown once**. Send it privately. At
  the first login the editor sets a new password and an authenticator app (two factors are
  mandatory) and saves 10 recovery codes.
- `reset` prints a new temporary password and ends the editor's sessions. The authenticator is
  kept, unless `--two-factor` is given (lost phone and no recovery code left).
- `list` shows each editor's role, two-factor state and last login. No secrets.

Owners manage editors from the site's menu; the CLI is the last resort (for example, the only
owner lost access). See [recovering access](../../docs/recovery.md).

## Init

Adds to a Next.js App Router project (in `app/` or `src/app/`), never overwriting a file:

- `app/api/stilus/[...stilus]/route.ts`: login, logout, save, undo and the menu
- `app/editar/page.tsx`: the editors' login page (`<LoginForm />`, two factors)
- `.env.example`: `STILUS_DATABASE_URL` and `STILUS_SECRET` (appended if the file exists)

Then it prints the line to add to the root layout (`<StilusLoader />`) and the next steps.
The generated files are the same the example site is built and tested with.

## What it finds

Only `Text`, `t` and `editableText` imported from `@davimurta/stilus-next` (aliases work).
`editableText()` takes the same arguments as `t()`, plus `multiline: true` in the options:

```tsx
<Text as="h1" k="home.hero.title" description="Título principal">Bem-vindo</Text>
<Text as="p" multiline k="about.body">Texto com várias linhas</Text>
<Text k="home.hero.title">{heroContent.title}</Text>   // heroContent is `as const`
await t("home.meta.title", "Título padrão");
await t("home.meta.description", "Descrição", { maxLength: 160, description: "Descrição da aba" });
<Text k="home.hero.title" maxLength={80}>Bem-vindo</Text>
```

- The source is parsed with the TypeScript compiler (AST), never with regex.
- Keys and descriptions must be string literals. Default texts may be literals or constants whose
  type is a single string (e.g. `heroContent.title` from an `as const` object, through imports and
  tsconfig `paths`), so sites that keep their copy in constant files work as they are. Anything
  else is an error with file and line, and `sync` sends nothing.
- The default text of `<Text>` follows React's whitespace rule, so it matches what the site renders.
- **Lists**: inside `.map()` over an `as const` list, the key may be a template literal built from
  the index (`i`, `i + 1`), the item or one of its properties. The CLI creates one key per item,
  with that item's default text:

  ```tsx
  const features = [
    { slug: "rapido", title: "Atendimento rápido" },
    { slug: "garantia", title: "Garantia de 90 dias" },
  ] as const;

  features.map((feature) => (
    <Text key={feature.slug} k={`home.features.${feature.slug}.title`}>
      {feature.title}
    </Text>
  ));
  // home.features.rapido.title, home.features.garantia.title
  ```

  Prefer a stable property (a slug) over the index: reordering the list then keeps each edit with
  its item. Adding an item creates its key on the next `sync`; removing one makes it orphan.

- `multiline` marks texts that accept line breaks. The page is the first segment of the key.
- `maxLength` (a whole number literal, 1 to 10 000) sets the character limit; the default text must
  fit in it. `sync` always sends it, so removing it from the code removes the limit.
- The same key with different default texts is a warning (the first one wins).

## Sync

Meant to run in CI or before `next build`. Settings come from the env, or `.env.local` / `.env`
in the current directory:

- With `STILUS_DATABASE_URL`, `sync` first applies pending migrations (so it is the only command
  CI needs), then registers the keys in the `stilus` schema, in one transaction.
- Without it, `sync` still talks to a 0.2 central panel (`STILUS_SITE_ID`, `STILUS_API_URL`,
  `STILUS_SITE_KEY`), until the panel is removed.

- New keys are created with their default text.
- Keys that left the code become `orphan` (kept with their history, hidden from the site).
- Edited values are never overwritten. A value never edited follows a new default (in the site
  database it is not even stored: the code's default is rendered).
- Descriptions, pages, single/multiline and `maxLength` are refreshed; removing `maxLength` from
  the code removes the limit.
- An empty scan is refused, so a wrong directory cannot orphan every key.

## Import (from the 0.2 central panel)

`stilus import` moves a site from the central panel to its own database. It needs
`STILUS_DATABASE_URL` and the old `STILUS_API_URL`, `STILUS_SITE_ID` and `STILUS_SITE_KEY`:

1. Reads the site's current texts from the panel (with the site key, read only).
2. Creates or updates the tables and registers the keys found in the code, like `sync`.
3. Copies each value that differs from the code's default. It becomes a version marked
   "importado do painel", so it can be undone back to the code.

Texts already edited in the site are kept, keys no longer in the code are skipped, and values the
site refuses (over `maxLength`, a line break in a single-line text) are listed and stay at the
default. Running it again changes nothing. Editors and the panel's history are not copied.
