import type { Metadata } from "next";
import { CreateUserForm } from "@/components/admin/create-user-form";
import { ResetPasswordButton } from "@/components/admin/reset-password-button";
import { PanelHeader } from "@/components/header";
import { getDb } from "@/db/client";
import { adminUserOverview } from "@/lib/admin";
import { messages } from "@/lib/messages";
import { requirePlatformAdmin } from "@/lib/panel-access";
import { AdminTabs } from "../admin-tabs";
import { formatDate } from "../format";

export const metadata: Metadata = { title: messages.admin.usersTitle };
const m = messages.admin;

export default async function AdminUsersPage() {
  const user = await requirePlatformAdmin();
  const users = await adminUserOverview(getDb());
  return (
    <>
      <PanelHeader user={user} />
      <main className="stack">
        <h1>{m.usersTitle}</h1>
        <AdminTabs current="users" />
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>{m.columns.name}</th>
                <th>{m.columns.email}</th>
                <th>{m.columns.sites}</th>
                <th>{m.columns.createdAt}</th>
                <th>
                  <span className="sr-only">{m.manage}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {users.map((row) => (
                <tr key={row.id}>
                  <td>
                    {row.name}
                    {row.isPlatformAdmin ? (
                      <span className="badge new">{m.platformAdminBadge}</span>
                    ) : null}
                  </td>
                  <td>{row.email}</td>
                  <td>{row.sites}</td>
                  <td>{formatDate(row.createdAt)}</td>
                  <td>{row.id === user.id ? null : <ResetPasswordButton email={row.email} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <CreateUserForm />
      </main>
    </>
  );
}
