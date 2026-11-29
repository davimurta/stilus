"use client";

import Link from "next/link";
import { useActionState } from "react";
import { requestPasswordReset, type RecoveryState } from "@/app/actions";
import { AuthBrand } from "@/components/auth-brand";
import { messages } from "@/lib/messages";

const initial: RecoveryState = { error: null, sent: false };
const m = messages.recovery;

export function RecoveryForm() {
  const [state, action, pending] = useActionState(requestPasswordReset, initial);
  return (
    <form action={action} className="auth-card" aria-label={m.title}>
      <AuthBrand />
      <div className="auth-head">
        <h1>{m.title}</h1>
        <p className="muted">{m.subtitle}</p>
      </div>
      {state.sent ? (
        <p role="status" className="notice">
          {m.sent}
        </p>
      ) : (
        <>
          <label className="field">
            {m.email}
            <input name="email" type="email" autoComplete="username" inputMode="email" required />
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
      <p className="auth-links">
        <Link href="/entrar">{m.back}</Link>
      </p>
    </form>
  );
}
