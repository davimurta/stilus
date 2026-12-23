# @davimurta/stilus-next

Stilus SDK for Next.js (App Router, Next 16). Renders editable texts on the server, with ISR and
a default text in the code for every key.

## Setup

Server-only environment variables (never prefix them with `NEXT_PUBLIC_`):

```bash
STILUS_SITE_ID=<site uuid>
STILUS_API_URL=https://your-stilus-panel.example.com
STILUS_SITE_KEY=<site API key>
STILUS_REVALIDATE_SECRET=<site revalidate secret, 32+ characters>
```

Route handlers, in `app/api/stilus/[...stilus]/route.ts`:

```ts
import { createStilusHandlers } from "@davimurta/stilus-next";

export const { GET, POST } = createStilusHandlers();
```

Editor loader, once in the root layout (renders nothing):

```tsx
import { StilusLoader } from "@davimurta/stilus-next/loader";

// inside <body>
<StilusLoader />;
```

Login page for editors, e.g. `app/editar/page.tsx` (static, no cookies read on render):

```tsx
import { LoginForm } from "@davimurta/stilus-next/client";

export default function EditLoginPage() {
  return <LoginForm />;
}
```

`LoginForm` renders a designed, self-contained login card (Stilus mark, title, e-mail, password,
error message). Its styles are scoped under `.stilus-login` with explicit values, so the site's
global CSS does not change it and it does not leak into the site. It sits inside your layout
(header and footer stay). Props:

- `redirectTo`: same-site path to open after login (default `/`).
- `apiBase`: base path of the Stilus route (default `/api/stilus`).
- `unstyled`: renders only the bare `<form>` with no classes or styles, to style it yourself.
- `forgotPasswordHref`: shows an "Esqueci minha senha" link, usually
  `<STILUS_API_URL>/recuperar-senha` (the page `stilus init` generates passes it).

If they are missing or invalid, the site still builds and renders the default texts (a warning
is logged once).

## Usage

```tsx
import { Text, t } from "@davimurta/stilus-next";

// Server Component. Renders <span data-stilus-key="home.hero.title">…</span>
<Text k="home.hero.title" description="Título principal">Bem-vindo</Text>

// Another element; its props are forwarded (works with next/link too)
<Text as="h1" k="home.hero.title">Bem-vindo</Text>
<Text as={Link} href="/contato" className="button" k="home.hero.cta">Fale conosco</Text>

// Outside JSX: metadata, alt, placeholder
export async function generateMetadata() {
  return { title: await t("home.meta.title", "Título padrão") };
}
```

- `children` is the default text and must be a plain string.
- `maxLength={160}` sets a character limit: the CLI syncs it, the API enforces it, and the editor
  shows a live counter ("12 de 160 caracteres") and refuses to save above it. `t()` takes it as a
  third argument: `t("home.meta.title", "Início", { maxLength: 60, description: "Título da aba" })`.
- Line breaks in a stored value render as `<br>`. Mark such texts with `multiline` so the CLI
  registers them as multiline (single-line texts reject line breaks).
- Values are always rendered as plain text (React escapes them). `dangerouslySetInnerHTML` is
  never forwarded.
- Client Components receive texts as props from a Server Component. To keep them editable, use
  `editableText()` on the server and `<EditableText>` on the client:

  ```tsx
  // page.tsx (Server Component)
  import { editableText } from "@davimurta/stilus-next";
  const question = await editableText("home.faq.q1", "Atendem sábado?", { maxLength: 120 });
  return <FaqItem question={question} />;

  // faq-item.tsx ("use client")
  import { EditableText } from "@davimurta/stilus-next/client";
  <EditableText as="h3" text={question} />;
  ```

  `editableText(key, default, { description?, maxLength?, multiline? })` returns a serializable
  `{ k, value, … }`; `EditableText` renders it like `<Text>` (plain text, `<br>` for line breaks,
  other props forwarded) and the editor can click it. The CLI reads the key from the
  `editableText()` call.

## How texts are fetched

### From the site's own database (0.3.0, in progress)

Set `STILUS_DATABASE_URL` (the site's Postgres, server-only) and run `stilus migrate`. When it is
set, the SDK reads the texts straight from the `stilus` schema and ignores the panel settings.

- One query for every edited text, deduplicated with `React.cache` and cached by Next
  (`unstable_cache`) with the tag `stilus:texts` and `revalidate: 3600`, so pages stay static/ISR.
- Texts nobody edited are not read: the default in the code wins.
- Any failure (connection, 5 s timeout, tables missing) falls back to the defaults and is not
  cached, so the next render tries again. Warnings never include the URL.
- On serverless hosts use the pooled URL (Neon, Supabase); prepared statements are off.

### From the central panel (until 0.3.0)

- One request per render pass for the whole site map (`GET /api/v1/sites/{siteId}/texts`),
  deduplicated with `React.cache`.
- Cached by Next (`force-cache`) with the tag `stilus:<siteId>` and `revalidate: 3600`, so pages
  stay static/ISR. The 1h interval is a safety net in case a revalidation webhook is lost.
- Any failure (network, 5 s timeout, non-200, unexpected payload) falls back to the default
  texts. A failed response is not cached, so the next revalidation tries again.

## Route handlers

### With the site's own database (0.3.0, in progress)

Needs `STILUS_DATABASE_URL` and `STILUS_SECRET` (at least 32 random characters; it encrypts the
authenticator keys). Every editor uses two factors; see
[decision 0013](../../docs/decisions/0013-editor-login-security.md).

| Route                           | What it does                                                                  |
| ------------------------------- | ----------------------------------------------------------------------------- |
| `POST /api/stilus/login`        | `{ email, password }`; opens a 5-minute challenge (`stilus_challenge` cookie) |
| `POST /api/stilus/login/enroll` | First login: the authenticator key and its QR code                            |
| `POST /api/stilus/login/verify` | `{ code, newPassword? }`; opens the session, returns recovery codes once      |
| `POST /api/stilus/session`      | The logged-in editor, or 401                                                  |
| `POST /api/stilus/logout`       | Ends the session and clears the cookies                                       |

- Only `POST` with a JSON body and the site's own `Origin`; answers are `no-store`.
- The session cookie is `__Host-stilus_session` over https (`HttpOnly`, `Secure`,
  `SameSite=Strict`), valid 2 hours idle and 24 hours at most. Only its hash is stored.
- Wrong passwords and unknown emails get the same answer. 5 failures (password or code) lock the
  email for 15 minutes, doubling up to 24 hours; 30 failures lock the IP.
- `<LoginForm>` walks through every step: password, QR code (first login, with a new password
  when it is temporary), code (or a recovery code), and the recovery codes to save.
- Create the first editor with `stilus editor add --email … --role owner`.
- The **Menu** in the editor bar edits any text (also ones not visible, like metadata), shows
  each text's history and restores versions; owners manage editors and see the activity. Every
  sensitive action asks for the current password again. See
  [decision 0014](../../docs/decisions/0014-editor-menu.md).
- Lost access: the owner resets editors from the menu, an editor with a recovery code replaces
  their own authenticator (Minha conta › Trocar app autenticador), and the CLI is the last resort.
  See [recovering access](../../docs/recovery.md).
- Only keys registered by `stilus sync` can be edited. Limits, single lines and the 10 000
  character cap are checked on the server too.

### With the central panel (until 0.3.0)

| Route                         | What it does                                                                       |
| ----------------------------- | ---------------------------------------------------------------------------------- |
| `POST /api/stilus/login`      | Relays `{ email, password }`; sets `stilus_session` (httpOnly) and `stilus_edit=1` |
| `POST /api/stilus/logout`     | Revokes the session centrally and clears both cookies                              |
| `POST /api/stilus/save`       | `{ key, value }`, relayed to the central API with the editor's token               |
| `POST /api/stilus/undo`       | `{ key }`, relayed the same way                                                    |
| `POST /api/stilus/revalidate` | Signed webhook from the central API; calls `revalidateTag`                         |

- Login, logout, save and undo only accept requests whose `Origin` matches the site (CSRF).
- Permission is always decided by the central API. `stilus_edit` only turns the editor UI on.
- The site API key is never sent with editor requests, and never reaches the browser.
- The webhook is rejected with a bad signature, a `ts` more than 5 minutes away, or another
  `siteId`. On success it calls `revalidateTag("stilus:<siteId>", { expire: 0 })`, so the next
  request renders the new text.

## Editor overlay

- The loader checks the readable `stilus_edit=1` cookie in the browser. Without it nothing else is
  downloaded; with it, the overlay is fetched with a dynamic `import()`. The e2e suite checks that
  no script downloaded by an anonymous visitor contains overlay code.
- Fixed toolbar: editing on/off, status (salvando, salvo, erro, atualização pendente), undo, sair.
- With editing on, editable texts are outlined on hover. A click edits the text in place (plain
  text, `contentEditable="plaintext-only"`); on links and buttons it edits instead of navigating.
  Enter or leaving the field saves, Shift+Enter adds a line break (only in `multiline` texts), Esc
  cancels. Pasted content is inserted as plain text (lines joined with spaces in single-line
  texts).
- Texts with `maxLength` show a live character counter in the toolbar; above the limit it turns red
  and saving is refused before any request.
- After a save or undo the page reloads, so React never works on a DOM it did not render; the
  status message is shown again after the reload.
- Undo walks back the texts saved in this browser tab, one step per click.
- Errors from the central API (for example the character limit) are shown in the toolbar and the
  text stays in edit mode.
