"use client";

import { useActionState } from "react";
import { resetPasswordAction, type AdminState } from "@/app/admin/actions";
import { messages } from "@/lib/messages";
import { ActionStatus } from "./action-status";
import { SecretBox } from "./secret-box";

const initial: AdminState = { error: null, notice: null };
const m = messages.admin;

/** Generates a new password for a user (shown once) and ends their sessions. */
export function ResetPasswordButton({ email }: { email: string }) {
  const [state, action, pending] = useActionState(resetPasswordAction, initial);
  return (
    <div className="row-actions">
      <form action={action}>
        <input type="hidden" name="email" value={email} />
        <button
          type="submit"
          className="link"
          disabled={pending}
          aria-label={`${m.resetPassword}: ${email}`}
        >
          {m.resetPassword}
        </button>
      </form>
      <ActionStatus state={state} />
      {state.secret ? <SecretBox label={m.passwordOnce} value={state.secret} /> : null}
    </div>
  );
}
