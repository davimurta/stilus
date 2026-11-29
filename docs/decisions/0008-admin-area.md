# 0008. Admin area in the panel and login design (Phase 4)

Date: 2026-11-29
Status: accepted

## Platform admins

- A new flag, `users.is_platform_admin` (migration `0003_platform_admin`), separates who manages
  the platform from site roles (`admin`/`editor` per site, unchanged). Platform admins see
  **Administração** and use `/admin`; everyone else gets a 404 there, like sites they cannot open.
- The first one is promoted from the command line (`admin promote --email`), which stays the
  fallback for everything. The development seed makes its admin a platform admin.
- Site admins do not manage members yet: one role that manages everything is enough for the
  current users, and keeps the permission model small. Revisit when a client manages their own
  team.

## Secrets shown once

- Server Actions return the secret (site settings block, new key, generated password) to the
  browser that asked for it, rendered in a read-only textarea with a copy button. It is not stored,
  not logged and gone after a reload. The settings block includes `STILUS_API_URL`
  (`BETTER_AUTH_URL`, or the request host) so it can be pasted as is.
- The revalidate URL defaults to `https://<domain>/api/stilus/revalidate`, the route `stilus init`
  generates. Domains are normalized (no scheme, path or trailing dot).
- Key rotation needs a confirmation checkbox, since the old key stops working at once.

## Safety rules

- The site owner cannot lose access to their site (`revoke` refuses), so a site never ends up
  without its admin. Admins cannot reset their own password from `/admin` (they use `/conta`, which
  asks for the current one).
- Every admin action writes `admin.*` to `activity_log` with who did it and the target, never a
  secret.

## Login design

- The SDK `LoginForm` and the panel `/entrar` share one look: a centered card with the Stilus mark
  (a pen nib), title, subtitle, 44px fields, full-width button, alert box and a small footer.
- The SDK styles are a `<style>` scoped under `.stilus-login` with explicit values (a test checks
  that every rule is scoped), so host CSS does not change it and it does not leak. It renders inside
  the site's layout. `unstyled` renders the bare form for sites that style it themselves.
