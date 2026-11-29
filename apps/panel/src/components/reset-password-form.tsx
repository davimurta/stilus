"use client";

import Link from "next/link";
import { useActionState } from "react";
import { resetPassword, type ResetState } from "@/app/actions";
import { AuthBrand } from "@/components/auth-brand";
import { messages } from "@/lib/messages";

const m = messages.reset;

export function ResetPasswordForm({ token }: { token: string | null }) {
  const initial: ResetState = token
    ? { error: null, invalidToken: false }
    : { error: m.invalidToken, invalidToken: true };
  const [state, action, pending] = useActionState(resetPassword, initial);
  return (
    <form action={action} className="auth-card" aria-label={m.title}>
      <AuthBrand />
      <div className="auth-head">
        <h1>{m.title}</h1>
        <p className="muted">{m.subtitle}</p>
      </div>
      {state.invalidToken ? (
        <>
          <p role="alert" className="alert">
            {state.error}
          </p>
          <p className="auth-links">
            <Link href="/recuperar-senha">{m.requestAgain}</Link>
          </p>
        </>
      ) : (
        <>
          <input type="hidden" name="token" value={token ?? ""} />
          <label className="field">
            {m.password}
            <input
              name="password"
              type="password"
              autoComplete="new-password"
              minLength={12}
              required
            />
          </label>
          <label className="field">
            {m.confirm}
            <input
              name="confirm"
              type="password"
              autoComplete="new-password"
              minLength={12}
              required
            />
          </label>
          {state.error ? (
            <p role="alert" className="alert">
              {state.error}
            </p>
          ) : null}
          <button type="submit" className="block" disabled={pending} aria-busy={pending}>
            {pending ? m.submitting : m.submit}
          </button>
        </>
      )}
    </form>
  );
}
