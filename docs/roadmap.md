# Roadmap

Phases 1 and 2 are done (MVP, panel, admin commands, `stilus init`, deploy, npm 0.1.x). The next
work is split in phases so each one ships on its own, with tests, docs and a release.

## Phase 3: release and documentation

- [x] Release 0.1.1 (CLI reads default texts from `as const` constants).
- [x] Complete README on GitHub: what Stilus is, how it works, quick start for a site, panel,
      CLI, SDK, configuration, deploy, security, development.
- [x] Publish to npm from GitHub Actions when a `v*` tag is pushed (npm trusted publishing, with
      provenance), so releases no longer need a personal token.

## Phase 4: login design and admin in the panel

- [x] Designed login pages: the site's `/editar` (`LoginForm` from the SDK) and the panel's
      `/entrar`, with one visual identity.
- [x] Admin area in the panel for platform admins: create sites (keys shown once), rotate the
      site key, create users, grant and revoke access. The command line stays as a fallback.

## Phase 5: password recovery

- [x] "Forgot password" on the panel: email with a one-time link (Better Auth reset flow), sent
      through an email provider (Resend). Rate limited like the login.

## Phase 6: editor improvements

- [ ] Texts inside Client Components: a client component that receives the value and key from a
      Server Component and is clickable in edit mode.
- [ ] Lists: keys for items rendered with `.map()` without writing one element per item.
- [x] Live character counter while editing (the limit is declared in the code with `maxLength`).

## Phase 7: reliable revalidation

- [ ] Background retries of the revalidation webhook with exponential backoff, after the 3
      attempts made during the save. The panel shows pending and failed revalidations.
