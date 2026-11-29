"use client";

import { useActionState } from "react";
import { createSiteAction, type AdminState } from "@/app/admin/actions";
import { messages } from "@/lib/messages";
import { ActionStatus } from "./action-status";
import { SecretBox } from "./secret-box";

const initial: AdminState = { error: null, notice: null };
const m = messages.admin;

export function CreateSiteForm({ defaultOwner }: { defaultOwner: string }) {
  const [state, action, pending] = useActionState(createSiteAction, initial);
  return (
    <section className="card stack" aria-labelledby="new-site">
      <h2 id="new-site">{m.newSite}</h2>
      <form action={action} className="form-grid">
        <label className="field">
          {m.siteName}
          <input name="name" required maxLength={200} />
        </label>
        <label className="field">
          {m.domain}
          <input name="domain" required maxLength={253} placeholder={m.domainHelp} />
        </label>
        <label className="field wide">
          {m.revalidateUrl}
          <input name="revalidateUrl" type="url" placeholder={m.revalidateUrlHelp} />
        </label>
        <label className="field wide">
          {m.owner}
          <input name="owner" type="email" required defaultValue={defaultOwner} />
        </label>
        <div className="wide">
          <button type="submit" disabled={pending}>
            {pending ? m.creatingSite : m.createSite}
          </button>
        </div>
      </form>
      <ActionStatus state={state} />
      {state.secret ? <SecretBox label={m.secretsOnce} value={state.secret} /> : null}
    </section>
  );
}
