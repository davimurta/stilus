"use client";

import { useActionState } from "react";
import { createUserAction, type AdminState } from "@/app/admin/actions";
import { messages } from "@/lib/messages";
import { ActionStatus } from "./action-status";
import { SecretBox } from "./secret-box";

const initial: AdminState = { error: null, notice: null };
const m = messages.admin;

export function CreateUserForm() {
  const [state, action, pending] = useActionState(createUserAction, initial);
  return (
    <section className="card stack" aria-labelledby="new-user">
      <h2 id="new-user">{m.newUser}</h2>
      <form action={action} className="inline-form">
        <label className="field">
          {m.userName}
          <input name="name" required maxLength={200} />
        </label>
        <label className="field">
          {m.userEmail}
          <input name="email" type="email" required />
        </label>
        <button type="submit" disabled={pending}>
          {pending ? m.creatingUser : m.createUser}
        </button>
      </form>
      <ActionStatus state={state} />
      {state.secret ? <SecretBox label={m.passwordOnce} value={state.secret} /> : null}
    </section>
  );
}
