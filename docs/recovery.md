# Recovering access (site database)

There is no email service: access is recovered inside the site, by the owner, and only as a last
resort by the developer with the database URL. Every step below is logged in the menu's
**Activity** tab. See [decision 0013](decisions/0013-editor-login-security.md).

| What happened                                     | Who fixes it | How                                                                                                                                      |
| ------------------------------------------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| An editor forgot the password                     | Owner        | Menu › Editores › **Nova senha temporária**. The authenticator is kept; the editor sets a new password at the next login.                |
| An editor lost the phone, still has codes         | The editor   | Log in with a **recovery code**, then Menu › Minha conta › **Trocar app autenticador**. That also issues 10 new codes.                   |
| An editor lost the phone and every code           | Owner        | Menu › Editores › **Redefinir 2FA**. The editor gets a temporary password and sets a new authenticator at the next login.                |
| An editor is locked after wrong attempts          | Owner        | Menu › Editores › **Desbloquear**, or wait (15 minutes, doubling up to 24 hours).                                                        |
| Someone else may have the account                 | The editor   | Minha conta shows the previous login and its IP. Change the password (ends the other sessions) and generate new codes.                   |
| A former editor should not edit any more          | Owner        | Menu › Editores › **Desativar** (ends their sessions at once).                                                                           |
| The only owner forgot the password or lost it all | Developer    | `STILUS_DATABASE_URL=… stilus editor reset --email <owner> [--two-factor]` prints a temporary password once. Send it privately.          |
| No owner is left                                  | Developer    | `stilus editor add --email <email> --role owner`.                                                                                        |
| `STILUS_SECRET` was lost or changed               | Developer    | Authenticator keys can no longer be read. Run `stilus editor reset --email <email> --two-factor` for each editor (`stilus editor list`). |

Notes:

- Changing the authenticator asks for the password first and keeps the old app working until a
  code from the new one is confirmed (10 minutes), so an abandoned change locks nobody out. Five
  wrong codes lock the account and end every session, like five wrong password confirmations.
- Logging in with a recovery code shows how many are left and points to changing the
  authenticator. The activity tab records it as "Entrou com um código de recuperação".
- The login page's "Esqueci minha senha" explains who can reset the access.
- Owners cannot reset or disable themselves from the menu, and the last active owner cannot be
  disabled. Keep at least two owners on sites that matter.
