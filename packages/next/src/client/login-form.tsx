"use client";

import { useState, type FormEvent } from "react";
import { LOGIN_CLASS, LOGIN_STYLES } from "./login-styles.js";
import { messages } from "./messages.js";

export type LoginFormProps = {
  /** Where to go after a successful login. Only same-site paths are accepted. Defaults to `/`. */
  redirectTo?: string;
  /** Base path of the Stilus route handlers. Defaults to `/api/stilus`. */
  apiBase?: string;
  /**
   * Renders only the bare form (no page layout, no styles), for sites that style it themselves.
   * Defaults to `false`: a full-page, self-contained login.
   */
  unstyled?: boolean;
  /**
   * Link to the panel's "forgot password" page (`<panel>/recuperar-senha`). Without it, the link is
   * not shown. `stilus init` passes it from STILUS_API_URL.
   */
  forgotPasswordHref?: string | undefined;
};

export function safePath(path: string | undefined): string {
  return path && path.startsWith("/") && !path.startsWith("//") ? path : "/";
}

/** Pen nib: the Stilus mark. */
function StilusMark() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path
        d="M12 3l5.5 7.5L12 21l-5.5-10.5L12 3z"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <path d="M12 9.5v5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="12" cy="9" r="1.3" fill="currentColor" />
    </svg>
  );
}

/** Login form for editors. Posts to the site's own Stilus route, which sets the session cookies. */
export function LoginForm({
  redirectTo,
  apiBase = "/api/stilus",
  unstyled = false,
  forgotPasswordHref,
}: LoginFormProps) {
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSubmitting(true);
    setErrorMessage(null);
    try {
      const response = await fetch(`${apiBase}/login`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: form.get("email"), password: form.get("password") }),
      });
      if (response.ok) {
        window.location.assign(safePath(redirectTo));
        return;
      }
      const body = (await response.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      setErrorMessage(body?.error?.message ?? messages.genericError);
    } catch {
      setErrorMessage(messages.genericError);
    }
    setSubmitting(false);
  }

  const c = (name: string) => (unstyled ? undefined : `${LOGIN_CLASS}__${name}`);

  const form = (
    <form onSubmit={onSubmit} aria-label={messages.loginTitle} className={c("card")}>
      {unstyled ? null : (
        <p className={c("brand")}>
          <span className={c("mark")}>
            <StilusMark />
          </span>
          <span className={c("name")}>Stilus</span>
        </p>
      )}
      <div className={c("head")}>
        <h1 className={c("title")}>{messages.loginTitle}</h1>
        {unstyled ? null : <p className={c("subtitle")}>{messages.loginSubtitle}</p>}
      </div>
      <label className={c("field")}>
        {messages.email}
        <input
          className={c("input")}
          name="email"
          type="email"
          autoComplete="username"
          inputMode="email"
          required
        />
      </label>
      <label className={c("field")}>
        {messages.password}
        <input
          className={c("input")}
          name="password"
          type="password"
          autoComplete="current-password"
          required
        />
      </label>
      {errorMessage ? (
        <p role="alert" className={c("alert")}>
          {errorMessage}
        </p>
      ) : null}
      <button className={c("button")} type="submit" disabled={submitting} aria-busy={submitting}>
        {submitting ? messages.submitting : messages.submit}
      </button>
      {forgotPasswordHref ? (
        <p className={c("links")}>
          <a className={c("link")} href={forgotPasswordHref}>
            {messages.forgotPassword}
          </a>
        </p>
      ) : null}
      {unstyled ? null : <p className={c("footer")}>{messages.loginFooter}</p>}
    </form>
  );

  if (unstyled) return form;
  return (
    <div className={LOGIN_CLASS}>
      <style>{LOGIN_STYLES}</style>
      {form}
    </div>
  );
}
