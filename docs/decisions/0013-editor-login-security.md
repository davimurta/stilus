# 0013. Editor login in the site

Date: 2026-12-22
Status: accepted

## Context

With texts in the site's database (0012), each site authenticates its own editors. A stolen editor
account can deface a client's site, so the login must make an attack improbable, not just harder.

## Threats considered

Password guessing and credential stuffing, phishing or a reused password, session theft, CSRF,
user enumeration, a leaked database dump, brute force on the second factor, and account lockout
used as an attack.

## Decision

### Two factors, always

- **TOTP (RFC 6238) is mandatory** for every editor: 6 digits, 30 s steps, one step of clock drift
  accepted, and a code is never accepted twice (the last used step is stored).
- On first login the editor must enroll (QR code and manual key) and confirm a code before any
  session exists. There is no way to skip it.
- Enrollment shows **10 recovery codes** once. They are stored hashed and each works once.
- The TOTP secret is encrypted with AES-256-GCM using a key derived from `STILUS_SECRET`, so a
  database dump alone does not reveal it.
- Passkeys (WebAuthn) may be added later as an extra factor.

### Passwords

- Hashed with **scrypt** from Node's `crypto` (N=2^17, r=8, p=1, 16-byte salt), compared in
  constant time. No native dependency in the client's site.
- At least 12 characters (at most 128), never equal to the email.
- New editors get a random temporary password and must change it at first login.
- An unknown email still runs scrypt against a dummy hash, and every failure answers the same
  `invalid_credentials`, so timing and messages do not reveal who is an editor.

### Two steps, one challenge

- A correct password creates a **login challenge**: a random 32-byte token kept only as a SHA-256
  hash, valid for 5 minutes, at most 5 code attempts, then discarded. Only a correct second factor
  turns it into a session.

### Rate limits

- Per email: after 5 failures (password or code) the account is locked for 15 minutes, doubling
  on each new lock up to 24 hours. A success resets the counter.
- Per IP: 30 failures in 15 minutes block that IP for 15 minutes. IPs come from the host's proxy
  headers, so this layer is best-effort; the per-email lock and the second factor are the real
  defence.
- Locks live in `stilus.throttles`, keyed `email:<address>` and `ip:<address>`, and unknown emails
  are counted too, so a lock never reveals whether an account exists. A correct password does not
  clear the email counter (only a full login does), so re-entering a known password never buys
  more code guesses.
- Known trade-off: anyone can lock an account by failing on purpose. The lock is temporary, the
  owner can unlock it, and with two factors guessing the password is not enough anyway.

### Sessions

- A random 32-byte token in a `__Host-stilus_session` cookie: `HttpOnly`, `Secure`,
  `SameSite=Strict`, `Path=/` (plain `stilus_session` over local http). Only its SHA-256 hash is in
  the database, so a dump gives no usable session.
- Idle timeout 2 hours, absolute limit 24 hours. Logout deletes the session.
- Changing the password, resetting two factors or disabling an editor deletes all of that
  editor's sessions.

### Requests

- Every state-changing route accepts only `POST` with a JSON body and an `Origin` equal to the
  site's own (CSRF), with `SameSite=Strict` as a second layer.
- Responses carry `Cache-Control: no-store`.
- Every login, failure, lock, password change and two-factor change goes to `stilus.activity` with
  the IP and user agent. The menu shows the editor's last login.

### Roles and recovery (no email service)

- Roles: `owner` and `editor`. The owner manages editors in the site's menu: invite (temporary
  password), reset another editor's password (their two factors stay), reset two factors, unlock
  and disable.
- Lost second factor: use a recovery code.
- Lost access with no owner to help: the developer runs
  `stilus editor reset --email` with the database URL, which only the developer and the host have.
- Email recovery is not built now; it can be added later as an option.

## Implementation notes (Phase 3)

- The QR code is encoded on the server with `uqr` (no dependencies) and sent as rows of modules;
  the form draws them as one SVG path, so no markup crosses the wire.
- The flow is `login` (challenge cookie, 5 minutes, `SameSite=Strict`), `login/enroll` (first
  login), `login/verify` (code and, when the password is temporary, the new one) and `logout`.
- The temporary passwords printed by `stilus editor` have about 99 bits
  (`xxxxx-xxxxx-xxxxx-xxxxx`, no look-alike characters).
- Tests cover RFC 6238 vectors, replayed codes, recovery codes used twice, expired challenges,
  locks for known and unknown emails, IP locks, idle and absolute session limits, and that no
  password, token, key or recovery code is stored in clear.

## Recovery (Phase 7)

- An editor can replace their own authenticator from the menu (lost or new phone): password
  first, then a code from the new app within 10 minutes. The new key is held in
  `editors.pending_totp_secret` (encrypted) and replaces the old one only after that code, so an
  abandoned change locks nobody out. Success issues new recovery codes and ends the other
  sessions; 5 wrong codes lock the email and end every session.
- After a login with a recovery code the form says how many are left and points to that change.
- "Esqueci minha senha" on the login page explains who can reset the access (no email service).
- Every scenario, from a forgotten password to a lost `STILUS_SECRET`, is in
  [docs/recovery.md](../recovery.md).

## Consequences

- `STILUS_SECRET` is required. Losing it means every editor enrolls two factors again (texts are
  not affected). Rotating it is a later feature.
- Editors need an authenticator app (Google Authenticator, 1Password, Authy...).
