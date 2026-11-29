"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { getDb } from "@/db/client";
import {
  AdminError,
  adminCreateSite,
  adminCreateUser,
  adminGrant,
  adminRevoke,
  adminRotateSiteKey,
  adminSetPassword,
  logAdminAction,
} from "@/lib/admin";
import { messages } from "@/lib/messages";
import { requirePlatformAdmin } from "@/lib/panel-access";
import { defaultRevalidateUrl, normalizeDomain, siteEnvBlock } from "@/lib/site-form";

/**
 * Result of an admin action. `secret` holds a value shown once (settings block or password): it is
 * returned to the browser that asked for it and never stored or logged.
 */
export type AdminState = { error: string | null; notice: string | null; secret?: string };

const field = (form: FormData, name: string) => {
  const value = form.get(name);
  return typeof value === "string" ? value : "";
};

async function panelUrl(): Promise<string> {
  if (process.env.BETTER_AUTH_URL) return process.env.BETTER_AUTH_URL.replace(/\/$/, "");
  const requestHeaders = await headers();
  const host = requestHeaders.get("x-forwarded-host") ?? requestHeaders.get("host") ?? "";
  const proto = requestHeaders.get("x-forwarded-proto") ?? "https";
  return `${proto}://${host}`;
}

/** Runs an admin action: platform admins only, AdminError messages shown, other errors hidden. */
async function run(action: () => Promise<AdminState>): Promise<AdminState> {
  try {
    return await action();
  } catch (error) {
    if (error instanceof AdminError) return { error: error.message, notice: null };
    console.error("[stilus] admin action failed", error);
    return { error: messages.admin.unexpected, notice: null };
  }
}

export async function createSiteAction(_previous: AdminState, form: FormData): Promise<AdminState> {
  const admin = await requirePlatformAdmin();
  return run(async () => {
    const domain = normalizeDomain(field(form, "domain"));
    const revalidateUrl = field(form, "revalidateUrl").trim() || defaultRevalidateUrl(domain);
    const db = getDb();
    const { site, apiKey, revalidateSecret } = await adminCreateSite(db, {
      name: field(form, "name"),
      domain,
      revalidateUrl,
      ownerEmail: field(form, "owner"),
    });
    await logAdminAction(db, {
      userId: admin.id,
      siteId: site.id,
      action: "admin.site_created",
      detail: `${site.name} (${site.domain})`,
    });
    revalidatePath("/admin/sites");
    return {
      error: null,
      notice: messages.admin.siteCreated(site.name),
      secret: siteEnvBlock({ siteId: site.id, apiUrl: await panelUrl(), apiKey, revalidateSecret }),
    };
  });
}

export async function rotateSiteKeyAction(
  _previous: AdminState,
  form: FormData,
): Promise<AdminState> {
  const admin = await requirePlatformAdmin();
  return run(async () => {
    const db = getDb();
    const { site, apiKey } = await adminRotateSiteKey(db, field(form, "siteId"));
    await logAdminAction(db, { userId: admin.id, siteId: site.id, action: "admin.key_rotated" });
    return {
      error: null,
      notice: messages.admin.rotated,
      secret: siteEnvBlock({ siteId: site.id, apiUrl: await panelUrl(), apiKey }),
    };
  });
}

export async function grantAction(_previous: AdminState, form: FormData): Promise<AdminState> {
  const admin = await requirePlatformAdmin();
  return run(async () => {
    const db = getDb();
    const { user, site, role } = await adminGrant(db, {
      email: field(form, "email"),
      siteId: field(form, "siteId"),
      role: field(form, "role"),
    });
    await logAdminAction(db, {
      userId: admin.id,
      siteId: site.id,
      action: "admin.access_granted",
      detail: `${user.email}: ${role}`,
    });
    revalidatePath(`/admin/sites/${site.id}`);
    const changed = field(form, "change") === "1";
    return {
      error: null,
      notice: changed ? messages.admin.roleChanged(user.email) : messages.admin.granted(user.email),
    };
  });
}

export async function revokeAction(_previous: AdminState, form: FormData): Promise<AdminState> {
  const admin = await requirePlatformAdmin();
  return run(async () => {
    const db = getDb();
    const { user, site } = await adminRevoke(db, {
      email: field(form, "email"),
      siteId: field(form, "siteId"),
    });
    await logAdminAction(db, {
      userId: admin.id,
      siteId: site.id,
      action: "admin.access_revoked",
      detail: user.email,
    });
    revalidatePath(`/admin/sites/${site.id}`);
    return { error: null, notice: messages.admin.revoked(user.email) };
  });
}

export async function createUserAction(_previous: AdminState, form: FormData): Promise<AdminState> {
  const admin = await requirePlatformAdmin();
  return run(async () => {
    const db = getDb();
    const { user, password } = await adminCreateUser(db, {
      email: field(form, "email"),
      name: field(form, "name"),
    });
    await logAdminAction(db, {
      userId: admin.id,
      action: "admin.user_created",
      detail: user.email,
    });
    revalidatePath("/admin/usuarios");
    return { error: null, notice: messages.admin.userCreated(user.email), secret: password };
  });
}

export async function resetPasswordAction(
  _previous: AdminState,
  form: FormData,
): Promise<AdminState> {
  const admin = await requirePlatformAdmin();
  return run(async () => {
    const db = getDb();
    const { user, password } = await adminSetPassword(db, { email: field(form, "email") });
    await logAdminAction(db, {
      userId: admin.id,
      action: "admin.password_reset",
      detail: user.email,
    });
    return { error: null, notice: messages.admin.passwordReset(user.email), secret: password };
  });
}
