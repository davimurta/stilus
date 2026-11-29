"use client";

import { useActionState } from "react";
import { login, type LoginState } from "@/app/actions";
import { BrandMark } from "@/components/brand-mark";
import { messages } from "@/lib/messages";

const initial: LoginState = { error: null };

export function LoginForm() {
  const [state, action, pending] = useActionState(login, initial);
  return (
    <form action={action} className="auth-card" aria-label={messages.login.title}>
      <p className="auth-brand">
        <span className="auth-mark">
          <BrandMark />
        </span>
        <span className="auth-name">{messages.appTitle}</span>
      </p>
      <div className="auth-head">
        <h1>{messages.login.title}</h1>
        <p className="muted">{messages.login.subtitle}</p>
      </div>
      <label className="field">
        {messages.login.email}
        <input name="email" type="email" autoComplete="username" inputMode="email" required />
      </label>
      <label className="field">
        {messages.login.password}
        <input name="password" type="password" autoComplete="current-password" required />
      </label>
      {state.error ? (
        <p role="alert" className="alert">
          {state.error}
        </p>
      ) : null}
      <button type="submit" className="block" disabled={pending} aria-busy={pending}>
        {pending ? messages.login.submitting : messages.login.submit}
      </button>
      <p className="auth-footer">{messages.login.footer}</p>
    </form>
  );
}
