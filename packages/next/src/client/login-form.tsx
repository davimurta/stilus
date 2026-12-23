"use client";

import { useEffect, useState, type FormEvent } from "react";
import { LOGIN_CLASS, LOGIN_STYLES } from "./login-styles.js";
import { messages } from "./messages.js";
import { QrCode, groupKey, recoveryFile } from "./two-factor.js";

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
   * Link to the panel's "forgot password" page (`<panel>/recuperar-senha`). Without it (site
   * database mode), "Esqueci minha senha" opens a short help on who can reset the access.
   */
  forgotPasswordHref?: string | undefined;
};

export function safePath(path: string | undefined): string {
  return path && path.startsWith("/") && !path.startsWith("//") ? path : "/";
}

export type Enrollment = { secret: string; qr: string[]; email: string };

export type LoginStep =
  | { name: "password" }
  | {
      name: "two-factor";
      mode: "enroll" | "verify";
      mustChangePassword: boolean;
      enrollment: Enrollment | null;
    }
  | { name: "recovery-codes"; codes: string[] }
  /** Signed in with a recovery code: points to replacing the authenticator. */
  | { name: "recovery-used"; left: number };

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

type ApiError = { error?: { message?: string } } | null;

async function postJson(url: string, body: unknown) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data: unknown = await response.json().catch(() => null);
  return { response, data };
}

const errorOf = (data: unknown) => (data as ApiError)?.error?.message ?? messages.genericError;

/**
 * Login form for editors. Posts to the site's own Stilus route, which sets the session cookies.
 * With the site's own database it continues with two factors: enrollment (QR code) on the first
 * login, the authenticator code afterwards, and the recovery codes once.
 */
export function LoginForm(props: LoginFormProps) {
  const { redirectTo, apiBase = "/api/stilus" } = props;
  const [step, setStep] = useState<LoginStep>({ name: "password" });
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const done = () => window.location.assign(safePath(redirectTo));

  const twoFactor = step.name === "two-factor" ? step : null;
  const needsEnrollment = twoFactor?.mode === "enroll" && twoFactor.enrollment === null;
  useEffect(() => {
    if (!needsEnrollment) return;
    let cancelled = false;
    void postJson(`${apiBase}/login/enroll`, {}).then(({ response, data }) => {
      if (cancelled) return;
      if (!response.ok) {
        setErrorMessage(errorOf(data));
        if (response.status === 401) setStep({ name: "password" });
        return;
      }
      setStep((current) =>
        current.name === "two-factor" ? { ...current, enrollment: data as Enrollment } : current,
      );
    });
    return () => {
      cancelled = true;
    };
  }, [needsEnrollment, apiBase]);

  async function submitPassword(form: FormData) {
    const { response, data } = await postJson(`${apiBase}/login`, {
      email: form.get("email"),
      password: form.get("password"),
    });
    if (!response.ok) return setErrorMessage(errorOf(data));
    const body = data as { step?: "enroll" | "verify"; mustChangePassword?: boolean } | null;
    // The central panel (until 0.3.0) answers without a step: the session is already open.
    if (!body?.step) return done();
    setStep({
      name: "two-factor",
      mode: body.step,
      mustChangePassword: Boolean(body.mustChangePassword),
      enrollment: null,
    });
  }

  async function submitCode(form: FormData, current: Extract<LoginStep, { name: "two-factor" }>) {
    const newPassword = current.mustChangePassword
      ? String(form.get("newPassword") ?? "")
      : undefined;
    if (current.mustChangePassword && newPassword !== form.get("repeatPassword")) {
      return setErrorMessage(messages.passwordsDiffer);
    }
    const { response, data } = await postJson(`${apiBase}/login/verify`, {
      code: String(form.get("code") ?? "").trim(),
      ...(newPassword !== undefined ? { newPassword } : {}),
    });
    if (!response.ok) {
      setErrorMessage(errorOf(data));
      if (
        response.status === 401 &&
        (data as { error?: { code?: string } })?.error?.code !== "invalid_code"
      ) {
        setStep({ name: "password" });
      }
      if (response.status === 429) setStep({ name: "password" });
      return;
    }
    const body = data as {
      recoveryCodes?: string[] | null;
      method?: string;
      recoveryCodesLeft?: number;
    };
    if (body.recoveryCodes?.length)
      return setStep({ name: "recovery-codes", codes: body.recoveryCodes });
    if (body.method === "recovery")
      return setStep({ name: "recovery-used", left: body.recoveryCodesLeft ?? 0 });
    done();
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (step.name === "recovery-codes" || step.name === "recovery-used") return done();
    setSubmitting(true);
    setErrorMessage(null);
    try {
      if (step.name === "password") await submitPassword(form);
      else await submitCode(form, step);
    } catch {
      setErrorMessage(messages.genericError);
    }
    setSubmitting(false);
  }

  return (
    <LoginView
      {...props}
      step={step}
      submitting={submitting}
      errorMessage={errorMessage}
      onSubmit={onSubmit}
      onBack={() => {
        setErrorMessage(null);
        setStep({ name: "password" });
      }}
    />
  );
}

export type LoginViewProps = LoginFormProps & {
  step: LoginStep;
  submitting?: boolean;
  errorMessage?: string | null;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  onBack?: () => void;
};

/** The markup of each step, without state (rendered by `LoginForm`, tested on its own). */
export function LoginView({
  unstyled = false,
  forgotPasswordHref,
  step,
  submitting = false,
  errorMessage = null,
  onSubmit,
  onBack,
}: LoginViewProps) {
  const c = (name: string) => (unstyled ? undefined : `${LOGIN_CLASS}__${name}`);
  const [copied, setCopied] = useState(false);

  const title =
    step.name === "password"
      ? messages.loginTitle
      : step.name === "two-factor"
        ? messages.twoFactorTitle
        : step.name === "recovery-used"
          ? messages.recoveryUsedTitle
          : messages.recoveryTitle;
  const subtitle =
    step.name === "password"
      ? messages.loginSubtitle
      : step.name === "two-factor"
        ? step.mode === "enroll"
          ? messages.enrollSubtitle
          : messages.verifySubtitle
        : step.name === "recovery-used"
          ? messages.recoveryUsedSubtitle(step.left)
          : messages.recoverySubtitle;

  // The hint sits outside the label, so the field's accessible name is only the label.
  const input = (name: string, label: string, attrs: Record<string, unknown>, hint?: string) => {
    const hintId = `stilus-login-${name}-hint`;
    const field = (
      <label className={c("field")}>
        {label}
        <input
          className={c("input")}
          {...attrs}
          {...(hint ? { "aria-describedby": hintId } : {})}
          name={name}
          required
        />
      </label>
    );
    if (!hint) return field;
    return (
      <div className={c("group")}>
        {field}
        <p id={hintId} className={c("hint")}>
          {hint}
        </p>
      </div>
    );
  };

  let body;
  if (step.name === "password") {
    body = (
      <>
        {input("email", messages.email, {
          type: "email",
          autoComplete: "username",
          inputMode: "email",
        })}
        {input("password", messages.password, {
          type: "password",
          autoComplete: "current-password",
        })}
      </>
    );
  } else if (step.name === "two-factor") {
    const enrolling = step.mode === "enroll";
    body = (
      <>
        {enrolling ? (
          step.enrollment ? (
            <div className={c("qr")}>
              <QrCode rows={step.enrollment.qr} className={c("qr-image")} />
              <p className={c("hint")}>{messages.manualKey}</p>
              <code className={c("key")}>{groupKey(step.enrollment.secret)}</code>
            </div>
          ) : (
            <p className={c("hint")}>{messages.loadingQr}</p>
          )
        ) : null}
        {step.mustChangePassword ? (
          <>
            <p className={c("hint")}>{messages.newPasswordIntro}</p>
            {input(
              "newPassword",
              messages.newPassword,
              { type: "password", autoComplete: "new-password", minLength: 12, maxLength: 128 },
              messages.newPasswordHint,
            )}
            {input("repeatPassword", messages.repeatPassword, {
              type: "password",
              autoComplete: "new-password",
              minLength: 12,
              maxLength: 128,
            })}
          </>
        ) : null}
        {input(
          "code",
          messages.code,
          enrolling
            ? {
                type: "text",
                inputMode: "numeric",
                autoComplete: "one-time-code",
                pattern: "[0-9 ]{6,7}",
                maxLength: 7,
              }
            : { type: "text", autoComplete: "one-time-code", maxLength: 32, autoFocus: true },
          enrolling ? undefined : messages.codeHint,
        )}
      </>
    );
  } else if (step.name === "recovery-used") {
    body = <p className={c("hint")}>{messages.recoveryUsedHint}</p>;
  } else {
    const text = step.codes.join("\n");
    body = (
      <>
        <ol className={c("codes")} aria-label={messages.recoveryTitle}>
          {step.codes.map((code) => (
            <li key={code}>
              <code>{code}</code>
            </li>
          ))}
        </ol>
        <div className={c("row")}>
          <button
            type="button"
            className={c("secondary")}
            onClick={() => {
              void navigator.clipboard?.writeText(text).then(() => setCopied(true));
            }}
          >
            {copied ? messages.copied : messages.copyCodes}
          </button>
          <button
            type="button"
            className={c("secondary")}
            onClick={() => {
              const url = URL.createObjectURL(
                new Blob([recoveryFile(step.codes, window.location.host)], { type: "text/plain" }),
              );
              const link = document.createElement("a");
              link.href = url;
              link.download = `stilus-recuperacao-${window.location.host}.txt`;
              link.click();
              URL.revokeObjectURL(url);
            }}
          >
            {messages.downloadCodes}
          </button>
        </div>
        <label className={c("check")}>
          <input type="checkbox" name="saved" required />
          {messages.savedCodes}
        </label>
      </>
    );
  }

  const label =
    step.name === "password"
      ? submitting
        ? messages.submitting
        : messages.submit
      : step.name === "two-factor"
        ? submitting
          ? messages.confirming
          : messages.confirm
        : messages.continue;

  const form = (
    <form onSubmit={onSubmit} aria-label={title} className={c("card")}>
      {unstyled ? null : (
        <p className={c("brand")}>
          <span className={c("mark")}>
            <StilusMark />
          </span>
          <span className={c("name")}>Stilus</span>
        </p>
      )}
      <div className={c("head")}>
        <h1 className={c("title")}>{title}</h1>
        {unstyled && step.name === "password" ? null : <p className={c("subtitle")}>{subtitle}</p>}
      </div>
      {body}
      {errorMessage ? (
        <p role="alert" className={c("alert")}>
          {errorMessage}
        </p>
      ) : null}
      <button
        className={c("button")}
        type="submit"
        disabled={
          submitting || (step.name === "two-factor" && step.mode === "enroll" && !step.enrollment)
        }
        aria-busy={submitting}
      >
        {label}
      </button>
      {step.name === "password" ? (
        forgotPasswordHref ? (
          <p className={c("links")}>
            <a className={c("link")} href={forgotPasswordHref}>
              {messages.forgotPassword}
            </a>
          </p>
        ) : (
          // Site database mode: no email service, so the help says who can reset the access.
          <details className={c("help")}>
            <summary className={c("link")}>{messages.forgotPassword}</summary>
            <p className={c("hint")}>{messages.forgotPasswordHelp}</p>
          </details>
        )
      ) : null}
      {step.name === "two-factor" ? (
        <p className={c("links")}>
          <button type="button" className={c("link-button")} onClick={onBack}>
            {messages.back}
          </button>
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
