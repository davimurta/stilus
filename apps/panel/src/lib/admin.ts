import { randomBytes } from "node:crypto";
import { and, asc, count, eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/client";
import {
  activityLog,
  memberships,
  revalidationRetries,
  sessions,
  sites,
  users,
} from "../db/schema";
import { generateSiteApiKey, hashSiteApiKey } from "./site-auth";
import { createUserWithPassword, setUserPassword } from "./users";

export const MIN_PASSWORD_LENGTH = 12;

export class AdminError extends Error {}

/** Random password for new accounts: 18 bytes, base64url (24 characters). */
export function generatePassword(): string {
  return randomBytes(18).toString("base64url");
}

function generateRevalidateSecret(): string {
  return randomBytes(32).toString("base64url");
}

const emailSchema = z.email().transform((email) => email.toLowerCase());
const passwordSchema = z
  .string()
  .min(MIN_PASSWORD_LENGTH, `A senha precisa de pelo menos ${MIN_PASSWORD_LENGTH} caracteres.`)
  .max(256);

function parse<T>(schema: z.ZodType<T>, value: unknown, label: string): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new AdminError(`${label}: ${result.error.issues[0]?.message ?? "inválido"}`);
  }
  return result.data;
}

async function findUser(db: Database, email: string) {
  const normalized = parse(emailSchema, email, "E-mail");
  const [user] = await db.select().from(users).where(eq(users.email, normalized)).limit(1);
  if (!user) throw new AdminError(`Usuário não encontrado: ${normalized}`);
  return user;
}

async function findSite(db: Database, siteId: string) {
  const id = parse(z.uuid(), siteId, "Site");
  const [site] = await db.select().from(sites).where(eq(sites.id, id)).limit(1);
  if (!site) throw new AdminError(`Site não encontrado: ${id}`);
  return site;
}

export async function adminCreateUser(
  db: Database,
  input: { email: string; name: string; password?: string },
) {
  const email = parse(emailSchema, input.email, "E-mail");
  const name = parse(z.string().trim().min(1).max(200), input.name, "Nome");
  const password = parse(passwordSchema, input.password ?? generatePassword(), "Senha");
  const [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (existing) throw new AdminError(`Já existe um usuário com o e-mail ${email}.`);
  const user = await createUserWithPassword(db, { name, email, password });
  return { user, password };
}

/** Sets a new password and ends every session of the user. */
export async function adminSetPassword(db: Database, input: { email: string; password?: string }) {
  const user = await findUser(db, input.email);
  const password = parse(passwordSchema, input.password ?? generatePassword(), "Senha");
  await setUserPassword(db, user.id, password);
  await db.delete(sessions).where(eq(sessions.userId, user.id));
  return { user, password };
}

export async function adminCreateSite(
  db: Database,
  input: { name: string; domain: string; revalidateUrl: string; ownerEmail: string },
) {
  const name = parse(z.string().trim().min(1).max(200), input.name, "Nome");
  const domain = parse(z.string().trim().min(1).max(253), input.domain, "Domínio");
  const revalidateUrl = parse(z.url(), input.revalidateUrl, "URL de revalidação");
  const owner = await findUser(db, input.ownerEmail);

  const apiKey = generateSiteApiKey();
  const revalidateSecret = generateRevalidateSecret();
  const site = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(sites)
      .values({
        name,
        domain,
        revalidateUrl,
        revalidateSecret,
        apiKeyHash: hashSiteApiKey(apiKey),
        ownerId: owner.id,
      })
      .returning();
    if (!created) throw new AdminError("Falha ao criar o site.");
    await tx.insert(memberships).values({ userId: owner.id, siteId: created.id, role: "admin" });
    return created;
  });
  return { site, apiKey, revalidateSecret };
}

/** Replaces the site API key. The old key stops working at once. */
export async function adminRotateSiteKey(db: Database, siteId: string) {
  const site = await findSite(db, siteId);
  const apiKey = generateSiteApiKey();
  await db
    .update(sites)
    .set({ apiKeyHash: hashSiteApiKey(apiKey) })
    .where(eq(sites.id, site.id));
  return { site, apiKey };
}

export async function adminGrant(
  db: Database,
  input: { email: string; siteId: string; role: string },
) {
  const user = await findUser(db, input.email);
  const site = await findSite(db, input.siteId);
  const role = parse(z.enum(["admin", "editor"]), input.role, "Papel");
  await db
    .insert(memberships)
    .values({ userId: user.id, siteId: site.id, role })
    .onConflictDoUpdate({ target: [memberships.userId, memberships.siteId], set: { role } });
  return { user, site, role };
}

export async function adminRevoke(db: Database, input: { email: string; siteId: string }) {
  const user = await findUser(db, input.email);
  const site = await findSite(db, input.siteId);
  if (site.ownerId === user.id) {
    throw new AdminError(`${user.email} é dono de ${site.name} e não pode perder o acesso.`);
  }
  const removed = await db
    .delete(memberships)
    .where(and(eq(memberships.userId, user.id), eq(memberships.siteId, site.id)))
    .returning();
  if (removed.length === 0) throw new AdminError(`${user.email} não tinha acesso a ${site.name}.`);
  return { user, site };
}

export async function adminListSites(db: Database) {
  return db
    .select({ id: sites.id, name: sites.name, domain: sites.domain })
    .from(sites)
    .orderBy(asc(sites.name));
}

/** Platform admins manage every site and user from the panel's /admin area. */
export async function adminSetPlatformAdmin(
  db: Database,
  input: { email: string; isPlatformAdmin: boolean },
) {
  const user = await findUser(db, input.email);
  await db
    .update(users)
    .set({ isPlatformAdmin: input.isPlatformAdmin })
    .where(eq(users.id, user.id));
  return { user };
}

export async function isPlatformAdmin(db: Database, userId: string): Promise<boolean> {
  const [row] = await db
    .select({ isPlatformAdmin: users.isPlatformAdmin })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row?.isPlatformAdmin === true;
}

export type AdminSiteRow = {
  id: string;
  name: string;
  domain: string;
  ownerEmail: string;
  members: number;
  createdAt: Date;
  /** Site revalidation: up to date, background retries running, or retries ran out. */
  revalidation: "ok" | "retrying" | "failed";
};

/** Every site, with its owner, member count and revalidation state. */
export async function adminSiteOverview(db: Database): Promise<AdminSiteRow[]> {
  const memberCounts = db
    .select({ siteId: memberships.siteId, members: count().as("members") })
    .from(memberships)
    .groupBy(memberships.siteId)
    .as("member_counts");
  const rows = await db
    .select({
      id: sites.id,
      name: sites.name,
      domain: sites.domain,
      ownerEmail: users.email,
      members: memberCounts.members,
      createdAt: sites.createdAt,
      retryStatus: revalidationRetries.status,
    })
    .from(sites)
    .innerJoin(users, eq(users.id, sites.ownerId))
    .leftJoin(memberCounts, eq(memberCounts.siteId, sites.id))
    .leftJoin(revalidationRetries, eq(revalidationRetries.siteId, sites.id))
    .orderBy(asc(sites.name));
  return rows.map(({ retryStatus, ...row }) => ({
    ...row,
    members: Number(row.members ?? 0),
    revalidation: retryStatus === "failed" ? "failed" : retryStatus ? "retrying" : "ok",
  }));
}

export type AdminMember = {
  userId: string;
  name: string;
  email: string;
  role: "admin" | "editor";
  isOwner: boolean;
};

/** A site with its members (owner first, then by email). */
export async function adminSiteDetail(db: Database, siteId: string) {
  const site = await findSite(db, siteId);
  const rows = await db
    .select({
      userId: users.id,
      name: users.name,
      email: users.email,
      role: memberships.role,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.siteId, site.id))
    .orderBy(asc(users.email));
  const members: AdminMember[] = rows
    .map((row) => ({ ...row, isOwner: row.userId === site.ownerId }))
    .sort((a, b) => Number(b.isOwner) - Number(a.isOwner));
  return {
    site: {
      id: site.id,
      name: site.name,
      domain: site.domain,
      revalidateUrl: site.revalidateUrl,
      createdAt: site.createdAt,
    },
    members,
  };
}

export type AdminUserRow = {
  id: string;
  name: string;
  email: string;
  isPlatformAdmin: boolean;
  sites: number;
  createdAt: Date;
};

/** Every user, with how many sites each one can edit. */
export async function adminUserOverview(db: Database): Promise<AdminUserRow[]> {
  const siteCounts = db
    .select({ userId: memberships.userId, sites: count().as("sites") })
    .from(memberships)
    .groupBy(memberships.userId)
    .as("site_counts");
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      isPlatformAdmin: users.isPlatformAdmin,
      sites: siteCounts.sites,
      createdAt: users.createdAt,
    })
    .from(users)
    .leftJoin(siteCounts, eq(siteCounts.userId, users.id))
    .orderBy(asc(users.email));
  return rows.map((row) => ({ ...row, sites: Number(row.sites ?? 0) }));
}

/** Audit trail of admin actions done from the panel. Never contains secrets. */
export async function logAdminAction(
  db: Database,
  entry: { userId: string; siteId?: string; action: string; detail?: string },
) {
  await db.insert(activityLog).values({
    userId: entry.userId,
    siteId: entry.siteId ?? null,
    action: entry.action,
    detail: entry.detail ?? null,
  });
}
