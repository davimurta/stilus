# 0014. Editor menu in the site

Date: 2026-12-22
Status: accepted

## Context

With the panel gone (0012), editors and owners need a place for what the panel did: texts that are
not visible on the page (metadata, closed FAQ answers), history, their own account, and, for
owners, the editors of the site.

## Decision

- A **Menu** button opens a side panel from the editor bar. It is only shown when `session`
  answers (site database mode) and its code is a separate chunk, downloaded on the first click.
- The panel lives in a **shadow root**: the site's CSS cannot change it and its CSS cannot leak.
  It is built with `textContent` only; no value from the server is parsed as HTML.
- Tabs:
  - **Textos** (everyone): every registered text, grouped by page, searchable (accents ignored),
    edited with a textarea and a live counter through the same `save` route as the overlay.
    History lists every version with its author; **Restaurar** puts an old version back as a new
    edit (history is never rewritten). Restoring the original makes the text follow the code
    again. Closing the menu reloads the page when something changed.
  - **Minha conta** (everyone): role, the previous login (date and IP, to spot one that was not
    theirs), recovery codes left, password change (ends every other session) and new recovery
    codes.
  - **Editores** (owners): invite (temporary password shown once), new temporary password, reset
    two factors, unlock, disable and enable. Nobody acts on themself here, and the last active
    owner cannot be disabled.
  - **Atividade** (owners): the 50 latest audit entries in Portuguese, with who and the IP.
- **Every sensitive action asks for the current password again** (password change, new recovery
  codes, every owner action). Wrong confirmations count towards the email lock (0013); the fifth
  one locks the email and ends all of the editor's sessions, so a stolen session cannot be used to
  guess the password.
- Routes: `POST /api/stilus/menu/overview`, `menu/history`, `menu/restore`, `menu/password`,
  `menu/recovery-codes`, `menu/editors/invite|reset|disable|unlock`. Same rules as the other
  routes: JSON, same origin, `no-store`, a valid session; owner routes answer 403 to editors.

## Consequences

- The site's owner is self-sufficient: the developer's CLI (`stilus editor reset`) is only needed
  when no owner can log in.
- Version history grows without limit; the menu shows the latest 50 versions of a text.
