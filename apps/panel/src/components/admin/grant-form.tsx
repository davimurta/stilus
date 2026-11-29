"use client";

import { useActionState } from "react";
import { grantAction, type AdminState } from "@/app/admin/actions";
import { messages } from "@/lib/messages";
import { ActionStatus } from "./action-status";

const initial: AdminState = { error: null, notice: null };
const m = messages.admin;

export function GrantForm({ siteId }: { siteId: string }) {
  const [state, action, pending] = useActionState(grantAction, initial);
  return (
    <section className="card stack" aria-labelledby="grant">
      <h2 id="grant">{m.grantTitle}</h2>
      <form action={action} className="inline-form">
        <input type="hidden" name="siteId" value={siteId} />
        <label className="field">
          {m.grantEmail}
          <input name="email" type="email" required />
        </label>
        <label className="field">
          {m.grantRole}
          <select name="role" defaultValue="editor">
            <option value="editor">{m.roles.editor}</option>
            <option value="admin">{m.roles.admin}</option>
          </select>
        </label>
        <button type="submit" disabled={pending}>
          {m.grant}
        </button>
      </form>
      <ActionStatus state={state} />
    </section>
  );
}
