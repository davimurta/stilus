/**
 * Schema migrations, applied in order by `migrate()`. Never edit a released migration: add a new
 * one. Every table lives in the `stilus` schema, so the site's own tables are never touched.
 */
export type Migration = { id: string; sql: string };

const initial = /* sql */ `
CREATE TABLE stilus.texts (
  key text PRIMARY KEY CHECK (char_length(key) BETWEEN 1 AND 200),
  default_value text NOT NULL,
  -- NULL while nobody has edited the text: the default from the code is shown.
  value text,
  description text,
  -- First segment of the key unless the code says otherwise; groups texts in the site's menu.
  page text,
  multiline boolean NOT NULL DEFAULT false,
  max_length integer CHECK (max_length > 0),
  orphaned_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE stilus.editors (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  role text NOT NULL CHECK (role IN ('owner', 'editor')),
  password_hash text NOT NULL,
  must_change_password boolean NOT NULL DEFAULT true,
  -- AES-256-GCM with a key derived from STILUS_SECRET; NULL until two factors are enrolled.
  totp_secret text,
  totp_enabled_at timestamptz,
  -- Last accepted TOTP step: a code is never accepted twice.
  totp_last_step bigint,
  -- A new authenticator being set up from the menu, until a code from it is confirmed.
  pending_totp_secret text,
  pending_totp_expires_at timestamptz,
  last_login_at timestamptz,
  disabled_at timestamptz,
  password_changed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX editors_email_key ON stilus.editors (lower(email));

CREATE TABLE stilus.text_versions (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  key text NOT NULL REFERENCES stilus.texts (key) ON DELETE CASCADE,
  value text NOT NULL,
  -- The value before the first edit was the default from the code: undoing back to it shows the
  -- code's default again (texts.value becomes NULL).
  is_default boolean NOT NULL DEFAULT false,
  editor_id uuid REFERENCES stilus.editors (id) ON DELETE SET NULL,
  -- Copied from the central panel by stilus import (no editor of this site wrote it).
  imported boolean NOT NULL DEFAULT false,
  -- clock_timestamp keeps the order of rows written in one transaction.
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX text_versions_key_idx ON stilus.text_versions (key, id DESC);

CREATE TABLE stilus.recovery_codes (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  editor_id uuid NOT NULL REFERENCES stilus.editors (id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at timestamptz,
  UNIQUE (editor_id, code_hash)
);

-- Between a correct password and a correct second factor. Tokens are kept only as SHA-256 hashes.
CREATE TABLE stilus.login_challenges (
  token_hash text PRIMARY KEY,
  editor_id uuid NOT NULL REFERENCES stilus.editors (id) ON DELETE CASCADE,
  attempts integer NOT NULL DEFAULT 0,
  -- Encrypted like editors.totp_secret; set while the editor enrolls two factors.
  pending_totp_secret text,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE stilus.sessions (
  token_hash text PRIMARY KEY,
  editor_id uuid NOT NULL REFERENCES stilus.editors (id) ON DELETE CASCADE,
  ip text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_editor_idx ON stilus.sessions (editor_id);

-- Login failures by "email:<address>" and "ip:<address>". Kept for unknown emails too, so a lock
-- never reveals whether an account exists.
CREATE TABLE stilus.throttles (
  key text PRIMARY KEY,
  failures integer NOT NULL DEFAULT 0,
  window_start timestamptz NOT NULL DEFAULT now(),
  lock_count integer NOT NULL DEFAULT 0,
  locked_until timestamptz
);

CREATE TABLE stilus.activity (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  editor_id uuid REFERENCES stilus.editors (id) ON DELETE SET NULL,
  action text NOT NULL,
  detail jsonb NOT NULL DEFAULT '{}'::jsonb,
  ip text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX activity_created_idx ON stilus.activity (created_at DESC);
`;

export const MIGRATIONS: readonly Migration[] = [{ id: "0001_initial", sql: initial }];
