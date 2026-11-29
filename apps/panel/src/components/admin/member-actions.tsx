"use client";

import { useActionState } from "react";
import { grantAction, revokeAction, type AdminState } from "@/app/admin/actions";
import { messages } from "@/lib/messages";
import { ActionStatus } from "./action-status";

const initial: AdminState = { error: null, notice: null };
const m = messages.admin;

/** Change the role of a member or remove their access. The owner keeps access. */
export function MemberActions(props: {
  siteId: string;
  email: string;
  role: "admin" | "editor";
  isOwner: boolean;
}) {
  const [roleState, changeRole, changing] = useActionState(grantAction, initial);
  const [revokeState, revoke, revoking] = useActionState(revokeAction, initial);
  if (props.isOwner) return null;
  const nextRole = props.role === "admin" ? "editor" : "admin";
  return (
    <div className="row-actions">
      <form action={changeRole}>
        <input type="hidden" name="siteId" value={props.siteId} />
        <input type="hidden" name="email" value={props.email} />
        <input type="hidden" name="role" value={nextRole} />
        <input type="hidden" name="change" value="1" />
        <button type="submit" className="link" disabled={changing}>
          {nextRole === "admin" ? m.makeAdmin : m.makeEditor}
        </button>
      </form>
      <form action={revoke}>
        <input type="hidden" name="siteId" value={props.siteId} />
        <input type="hidden" name="email" value={props.email} />
        <button
          type="submit"
          className="link danger-link"
          disabled={revoking}
          aria-label={`${m.revoke}: ${props.email}`}
        >
          {m.revoke}
        </button>
      </form>
      <ActionStatus state={roleState.error ? roleState : revokeState} />
    </div>
  );
}
