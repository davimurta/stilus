import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { GrantForm } from "@/components/admin/grant-form";
import { MemberActions } from "@/components/admin/member-actions";
import { RotateKeyForm } from "@/components/admin/rotate-key-form";
import { PanelHeader } from "@/components/header";
import { getDb } from "@/db/client";
import { AdminError, adminSiteDetail } from "@/lib/admin";
import { messages } from "@/lib/messages";
import { requirePlatformAdmin } from "@/lib/panel-access";
import { formatDate } from "../../format";

export const metadata: Metadata = { title: messages.admin.sitesTitle };
const m = messages.admin;

async function load(siteId: string) {
  try {
    return await adminSiteDetail(getDb(), siteId);
  } catch (error) {
    if (error instanceof AdminError) notFound();
    throw error;
  }
}

export default async function AdminSitePage({ params }: PageProps<"/admin/sites/[siteId]">) {
  const user = await requirePlatformAdmin();
  const { siteId } = await params;
  const { site, members } = await load(siteId);
  return (
    <>
      <PanelHeader user={user} />
      <main className="stack">
        <p>
          <Link href="/admin/sites">← {m.backToSites}</Link>
        </p>
        <h1>{site.name}</h1>
        <section className="card stack" aria-labelledby="settings">
          <h2 id="settings">{m.siteSettings}</h2>
          <dl className="meta">
            <dt>{m.columns.domain}</dt>
            <dd>{site.domain}</dd>
            <dt>STILUS_SITE_ID</dt>
            <dd>
              <code>{site.id}</code>
            </dd>
            <dt>{m.revalidateUrl}</dt>
            <dd>
              <code>{site.revalidateUrl}</code>
            </dd>
            <dt>{m.columns.createdAt}</dt>
            <dd>{formatDate(site.createdAt)}</dd>
          </dl>
          <p>
            <Link href={`/sites/${site.id}`}>{messages.texts.title(site.name)}</Link>
          </p>
        </section>
        <section className="card stack" aria-labelledby="members">
          <h2 id="members">{m.members}</h2>
          {members.length === 0 ? (
            <p className="muted">{m.noMembers}</p>
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>{m.columns.name}</th>
                    <th>{m.columns.email}</th>
                    <th>{m.columns.role}</th>
                    <th>
                      <span className="sr-only">{m.manage}</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((member) => (
                    <tr key={member.userId}>
                      <td>
                        {member.name}
                        {member.isOwner ? <span className="badge new">{m.ownerBadge}</span> : null}
                      </td>
                      <td>{member.email}</td>
                      <td>{m.roles[member.role]}</td>
                      <td>
                        <MemberActions
                          siteId={site.id}
                          email={member.email}
                          role={member.role}
                          isOwner={member.isOwner}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
        <GrantForm siteId={site.id} />
        <RotateKeyForm siteId={site.id} />
      </main>
    </>
  );
}
