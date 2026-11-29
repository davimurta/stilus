import { expect, test, type Page } from "@playwright/test";
import { randomBytes } from "node:crypto";
import { ADMIN, OUTSIDER, PANEL_URL } from "./support/env";

async function panelLogin(page: Page, credentials: { email: string; password: string }) {
  await page.goto(`${PANEL_URL}/entrar`);
  await page.getByLabel("E-mail").fill(credentials.email);
  await page.getByLabel("Senha").fill(credentials.password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(`${PANEL_URL}/sites`);
}

const secretOf = (page: Page, label: RegExp) =>
  page.getByRole("textbox", { name: label }).inputValue();

test("the admin area is hidden from users who are not platform admins", async ({ page }) => {
  await panelLogin(page, OUTSIDER);
  await expect(page.getByRole("link", { name: "Administração" })).toHaveCount(0);
  const response = await page.goto(`${PANEL_URL}/admin/sites`);
  expect(response?.status()).toBe(404);
  expect((await page.goto(`${PANEL_URL}/admin/usuarios`))?.status()).toBe(404);
});

test("a platform admin creates a site and a user, manages access and rotates the key", async ({
  page,
  browser,
}) => {
  const suffix = randomBytes(3).toString("hex");
  const siteName = `Site admin ${suffix}`;
  const userEmail = `editor-${suffix}@example.com`;

  await panelLogin(page, ADMIN);
  await page.getByRole("link", { name: "Administração" }).click();
  await expect(page).toHaveURL(`${PANEL_URL}/admin/sites`);

  // Create a site: its settings are shown once, with the default revalidate URL.
  const newSite = page.getByRole("region", { name: "Novo site" });
  await newSite.getByLabel("Nome do site").fill(siteName);
  await newSite.getByLabel("Domínio (sem https://)").fill(`https://site-${suffix}.example.com/`);
  await newSite.getByRole("button", { name: "Criar site" }).click();
  await expect(newSite.getByRole("status")).toHaveText(`Site ${siteName} criado.`);
  const settings = await secretOf(page, /aparecem uma única vez/);
  expect(settings).toMatch(
    /^STILUS_SITE_ID=[0-9a-f-]{36}\nSTILUS_API_URL=http.+\nSTILUS_SITE_KEY=\S+\nSTILUS_REVALIDATE_SECRET=\S+$/,
  );
  await page.reload();
  await expect(page.getByRole("textbox", { name: /aparecem uma única vez/ })).toHaveCount(0);

  // Create a user: the generated password is shown once and works.
  await page.getByRole("link", { name: "Usuários" }).click();
  const newUser = page.getByRole("region", { name: "Novo usuário" });
  await newUser.getByLabel("Nome").fill("Editora");
  await newUser.getByLabel("E-mail").fill(userEmail);
  await newUser.getByRole("button", { name: "Criar usuário" }).click();
  await expect(newUser.getByRole("status")).toHaveText(`Usuário ${userEmail} criado.`);
  const password = await secretOf(page, /Senha gerada/);
  expect(password).toMatch(/^[A-Za-z0-9_-]{24}$/);

  // Grant access to the new site, change the role, then revoke.
  const tabs = page.getByRole("navigation", { name: "Administração" });
  await tabs.getByRole("link", { name: "Sites" }).click();
  await page.getByRole("link", { name: `Gerenciar: ${siteName}` }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(siteName);
  const members = page.getByRole("region", { name: "Membros" });
  await expect(members.getByRole("row")).toHaveCount(2); // header + owner
  await expect(members.getByRole("row", { name: /Dono/ })).toContainText(ADMIN.email);

  const grant = page.getByRole("region", { name: "Dar acesso" });
  await grant.getByLabel("E-mail do usuário").fill(userEmail);
  await grant.getByRole("button", { name: "Dar acesso" }).click();
  await expect(grant.getByRole("status")).toHaveText(`${userEmail} agora tem acesso.`);
  const row = members.getByRole("row", { name: new RegExp(userEmail) });
  await expect(row).toContainText("Editor");

  const editor = await browser.newPage();
  await panelLogin(editor, { email: userEmail, password });
  await expect(editor.getByRole("link", { name: siteName })).toBeVisible();
  await editor.close();

  await row.getByRole("button", { name: "Tornar administrador" }).click();
  await expect(row).toContainText("Administrador");
  await row.getByRole("button", { name: `Remover acesso: ${userEmail}` }).click();
  await expect(members.getByRole("row", { name: new RegExp(userEmail) })).toHaveCount(0);

  // Rotate the key: needs the confirmation, shows the new key once.
  const rotate = page.getByRole("region", { name: "Chave da API do site" });
  await rotate.getByLabel("Confirmo que vou atualizar a chave no site").check();
  await rotate.getByRole("button", { name: "Gerar nova chave" }).click();
  await expect(rotate.getByRole("status")).toHaveText(
    "Nova chave gerada. A anterior deixou de funcionar.",
  );
  const rotated = await secretOf(page, /aparecem uma única vez/);
  const newKey = rotated.match(/STILUS_SITE_KEY=(\S+)/)?.[1] ?? "";
  expect(newKey).not.toBe("");
  expect(settings).not.toContain(newKey);
});

test("a platform admin generates a new password for another user, never for themselves", async ({
  page,
}) => {
  const email = `reset-${randomBytes(3).toString("hex")}@example.com`;
  await panelLogin(page, ADMIN);
  await page.goto(`${PANEL_URL}/admin/usuarios`);
  const newUser = page.getByRole("region", { name: "Novo usuário" });
  await newUser.getByLabel("Nome").fill("Reset");
  await newUser.getByLabel("E-mail").fill(email);
  await newUser.getByRole("button", { name: "Criar usuário" }).click();
  const first = await secretOf(page, /Senha gerada/);

  await page.reload();
  await expect(
    page.getByRole("row", { name: new RegExp(ADMIN.email) }).getByRole("button"),
  ).toHaveCount(0);
  const row = page.getByRole("row", { name: new RegExp(email) });
  await row.getByRole("button", { name: `Gerar nova senha: ${email}` }).click();
  await expect(row.getByRole("status")).toHaveText(
    `Nova senha de ${email}. As sessões dela foram encerradas.`,
  );
  const second = await row.getByRole("textbox", { name: /Senha gerada/ }).inputValue();
  expect(second).toMatch(/^[A-Za-z0-9_-]{24}$/);
  expect(second).not.toBe(first);
});
