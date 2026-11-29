import type { Metadata } from "next";
import Link from "next/link";
import { CreateSiteForm } from "@/components/admin/create-site-form";
import { PanelHeader } from "@/components/header";
import { getDb } from "@/db/client";
import { adminSiteOverview } from "@/lib/admin";
import { messages } from "@/lib/messages";
import { requirePlatformAdmin } from "@/lib/panel-access";
import { AdminTabs } from "../admin-tabs";
import { formatDate } from "../format";

export const metadata: Metadata = { title: messages.admin.sitesTitle };
const m = messages.admin;

export default async function AdminSitesPage() {
  const user = await requirePlatformAdmin();
  const sites = await adminSiteOverview(getDb());
  return (
    <>
      <PanelHeader user={user} />
      <main className="stack">
        <h1>{m.sitesTitle}</h1>
        <AdminTabs current="sites" />
        {sites.length === 0 ? (
          <p className="muted">{m.noSites}</p>
        ) : (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>{m.columns.name}</th>
                  <th>{m.columns.domain}</th>
                  <th>{m.columns.owner}</th>
                  <th>{m.columns.members}</th>
                  <th>{m.columns.revalidation}</th>
                  <th>{m.columns.createdAt}</th>
                  <th>
                    <span className="sr-only">{m.manage}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {sites.map((site) => (
                  <tr key={site.id}>
                    <td>{site.name}</td>
                    <td>{site.domain}</td>
                    <td>{site.ownerEmail}</td>
                    <td>{site.members}</td>
                    <td>
                      {site.revalidation === "ok" ? (
                        m.revalidationState.ok
                      ) : (
                        <span className="badge orphan">
                          {m.revalidationState[site.revalidation]}
                        </span>
                      )}
                    </td>
                    <td>{formatDate(site.createdAt)}</td>
                    <td>
                      <Link
                        href={`/admin/sites/${site.id}`}
                        aria-label={`${m.manage}: ${site.name}`}
                      >
                        {m.manage}
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <CreateSiteForm defaultOwner={user.email} />
      </main>
    </>
  );
}
