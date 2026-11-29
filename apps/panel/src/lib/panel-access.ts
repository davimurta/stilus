import { notFound, redirect } from "next/navigation";
import { getDb } from "../db/client";
import { isPlatformAdmin } from "./admin";
import { getPanelUser, type AuthenticatedUser } from "./auth";
import { listUserSites, type SiteAccess } from "./users";

export type PanelUser = AuthenticatedUser & { isPlatformAdmin: boolean };

/** Logged-in panel user, or a redirect to the login page. */
export async function requirePanelUser(): Promise<PanelUser> {
  const user = await getPanelUser();
  if (!user) redirect("/entrar");
  return { ...user, isPlatformAdmin: await isPlatformAdmin(getDb(), user.id) };
}

/** A platform admin; a 404 for everyone else (no hint that the admin area exists). */
export async function requirePlatformAdmin(): Promise<PanelUser> {
  const user = await requirePanelUser();
  if (!user.isPlatformAdmin) notFound();
  return user;
}

/** The site, if the logged-in user is a member; a 404 otherwise (no hint that it exists). */
export async function requireSiteAccess(
  siteId: string,
): Promise<{ user: PanelUser; site: SiteAccess }> {
  const user = await requirePanelUser();
  const site = (await listUserSites(getDb(), user.id)).find((item) => item.id === siteId);
  if (!site) notFound();
  return { user, site };
}
