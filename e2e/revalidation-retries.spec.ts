import { expect, test } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq } from "drizzle-orm";
import { createDatabase } from "../apps/panel/src/db/client";
import { memberships, revalidationRetries, sites, texts, users } from "../apps/panel/src/db/schema";
import { hashSiteApiKey } from "../apps/panel/src/lib/site-auth";
import { ADMIN, E2E_DATABASE_URL, PANEL_URL } from "./support/env";

/** A stand-in for a site's revalidation webhook that fails until told otherwise. */
function fakeSite() {
  const state = { status: 503, calls: 0 };
  const server: Server = createServer((_request, response) => {
    state.calls += 1;
    response.writeHead(state.status).end();
  });
  return {
    state,
    start: () =>
      new Promise<string>((resolve) =>
        server.listen(0, "127.0.0.1", () =>
          resolve(
            `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/stilus/revalidate`,
          ),
        ),
      ),
    stop: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("a site that does not answer is retried in the background until it does", async ({ page }) => {
  const site = fakeSite();
  const revalidateUrl = await site.start();
  const { db, sql } = createDatabase(E2E_DATABASE_URL);
  try {
    const [admin] = await db.select().from(users).where(eq(users.email, ADMIN.email));
    if (!admin) throw new Error("The e2e admin is missing.");
    const [created] = await db
      .insert(sites)
      .values({
        name: `Site fora do ar ${randomBytes(3).toString("hex")}`,
        domain: "fora-do-ar.example.com",
        apiKeyHash: hashSiteApiKey(`stilus_sk_${randomBytes(16).toString("hex")}`),
        revalidateUrl,
        revalidateSecret: randomBytes(32).toString("hex"),
        ownerId: admin.id,
      })
      .returning();
    if (!created) throw new Error("Failed to create the site.");
    const siteId = created.id;
    await db.insert(memberships).values({ userId: admin.id, siteId, role: "admin" });
    await db.insert(texts).values({ siteId, key: "home.title", value: "Olá", defaultValue: "Olá" });

    await page.goto(`${PANEL_URL}/entrar`);
    await page.getByLabel("E-mail").fill(ADMIN.email);
    await page.getByLabel("Senha").fill(ADMIN.password);
    await page.getByRole("button", { name: "Entrar" }).click();
    await expect(page).toHaveURL(`${PANEL_URL}/sites`);
    await page.goto(`${PANEL_URL}/sites/${siteId}/textos/home.title`);

    const editor = page.getByRole("form", { name: "Texto atual" });
    await editor.getByLabel("Texto atual").fill("Olá de novo");
    await editor.getByRole("button", { name: "Salvar" }).click();
    await expect(editor.getByRole("status")).toHaveText("Salvo, atualização do site pendente.");
    expect(site.state.calls).toBe(3); // the in-request attempts

    await page.reload();
    const banner = page.getByRole("region", { name: "Atualização pendente" });
    await expect(banner).toContainText("Tentando de novo automaticamente: próxima tentativa às");
    await expect(banner).toContainText("(0 de 10 feitas)");
    await expect(banner).toContainText("Último erro: HTTP 503");

    // The site comes back; make the next retry due now instead of in 30 seconds.
    site.state.status = 200;
    await db
      .update(revalidationRetries)
      .set({ nextAttemptAt: new Date() })
      .where(eq(revalidationRetries.siteId, siteId));

    await expect
      .poll(
        async () => {
          await page.reload();
          return banner.count();
        },
        { timeout: 15_000 },
      )
      .toBe(0);
    expect(site.state.calls).toBe(4);
  } finally {
    await sql.end();
    await site.stop();
  }
});
