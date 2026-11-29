"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb } from "@/db/client";
import { MIN_PASSWORD_LENGTH } from "@/lib/admin";
import { getAuth } from "@/lib/auth";
import { isLoginBlocked, recordLoginFailure } from "@/lib/login-throttle";
import { messages } from "@/lib/messages";
import { isResetBlocked, recordResetRequest } from "@/lib/password-reset";

export type LoginState = { error: string | null };

const loginSchema = z.object({
  email: z.email().max(320),
  password: z.string().min(1).max(256),
});

export async function login(_previous: LoginState, form: FormData): Promise<LoginState> {
  const parsed = loginSchema.safeParse({
    email: form.get("email"),
    password: form.get("password"),
  });
  if (!parsed.success) return { error: messages.login.missing };

  const db = getDb();
  const email = parsed.data.email.toLowerCase();
  if (await isLoginBlocked(db, email)) return { error: messages.login.blocked };
  try {
    // nextCookies() stores the session cookie from this Server Action.
    await getAuth().api.signInEmail({
      body: { email, password: parsed.data.password },
      headers: await headers(),
    });
  } catch {
    await recordLoginFailure(db, email);
    return { error: messages.login.invalid };
  }
  redirect("/sites");
}

export async function logout(): Promise<void> {
  await getAuth()
    .api.signOut({ headers: await headers() })
    .catch(() => undefined);
  redirect("/entrar");
}

export type RecoveryState = { error: string | null; sent: boolean };

/** Sends the reset link. Same answer whether the e-mail exists or not (no account discovery). */
export async function requestPasswordReset(
  _previous: RecoveryState,
  form: FormData,
): Promise<RecoveryState> {
  const parsed = z.email().max(320).safeParse(form.get("email"));
  if (!parsed.success) return { error: messages.recovery.invalidEmail, sent: false };
  const email = parsed.data.toLowerCase();
  const db = getDb();
  if (await isResetBlocked(db, email)) return { error: messages.recovery.blocked, sent: false };
  await recordResetRequest(db, email);
  await getAuth()
    .api.requestPasswordReset({ body: { email } })
    .catch((error: unknown) => console.error("[stilus] password reset request failed", error));
  return { error: null, sent: true };
}

export type ResetState = { error: string | null; invalidToken: boolean };

export async function resetPassword(_previous: ResetState, form: FormData): Promise<ResetState> {
  const token = form.get("token");
  const password = form.get("password");
  const confirm = form.get("confirm");
  if (typeof token !== "string" || token === "") {
    return { error: messages.reset.invalidToken, invalidToken: true };
  }
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    return { error: messages.reset.tooShort, invalidToken: false };
  }
  if (password !== confirm) return { error: messages.reset.mismatch, invalidToken: false };
  try {
    await getAuth().api.resetPassword({ body: { token, newPassword: password } });
  } catch {
    return { error: messages.reset.invalidToken, invalidToken: true };
  }
  redirect("/entrar?senha=redefinida");
}
