# example-site

Next.js site used to develop and test the Stilus SDK. Not published.

```bash
pnpm --filter example-site dev    # http://localhost:3100
pnpm --filter example-site build
pnpm --filter example-site start  # http://localhost:3100
```

Pages: `/` (home), `/sobre` (about), `/contato` (contact), `/editar` (editor login). Every page must stay static/ISR; the e2e suite checks it.

Texts use `<Text>` and `t()` from `@davimurta/stilus-next`. Without settings the site renders the
default texts. To edit them locally, in the site's own database:

```bash
pnpm db:up
cp apps/example-site/.env.example apps/example-site/.env
pnpm --filter @davimurta/stilus build
set -a; . apps/example-site/.env; set +a
node packages/cli/dist/cli.js sync apps/example-site
node packages/cli/dist/cli.js editor add --email you@example.com --role owner
pnpm --filter example-site dev   # log in at http://localhost:3100/editar
```

`EXAMPLE_SITE_DIST_DIR` changes the build folder; the e2e suite uses it to build the site twice.
