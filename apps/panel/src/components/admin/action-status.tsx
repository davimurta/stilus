import type { AdminState } from "@/app/admin/actions";

/** Notice or error of an admin action (role=status / role=alert). */
export function ActionStatus({ state }: { state: AdminState }) {
  if (state.error) {
    return (
      <p role="alert" className="alert">
        {state.error}
      </p>
    );
  }
  if (state.notice) {
    return (
      <p role="status" className="notice">
        {state.notice}
      </p>
    );
  }
  return null;
}
