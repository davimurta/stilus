"use client";

import { useActionState } from "react";
import { rotateSiteKeyAction, type AdminState } from "@/app/admin/actions";
import { messages } from "@/lib/messages";
import { ActionStatus } from "./action-status";
import { SecretBox } from "./secret-box";

const initial: AdminState = { error: null, notice: null };
const m = messages.admin;

export function RotateKeyForm({ siteId }: { siteId: string }) {
  const [state, action, pending] = useActionState(rotateSiteKeyAction, initial);
  return (
    <section className="card stack" aria-labelledby="rotate-key">
      <h2 id="rotate-key">{m.rotateTitle}</h2>
      <p className="muted">{m.rotateHelp}</p>
      <form action={action} className="stack">
        <input type="hidden" name="siteId" value={siteId} />
        <label className="check">
          <input type="checkbox" name="confirm" required />
          {m.rotateConfirm}
        </label>
        <div>
          <button type="submit" className="danger" disabled={pending}>
            {m.rotate}
          </button>
        </div>
      </form>
      <ActionStatus state={state} />
      {state.secret ? <SecretBox label={m.secretsOnce} value={state.secret} /> : null}
    </section>
  );
}
