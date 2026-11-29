import { expect, test, type Page } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createDatabase } from "../apps/panel/src/db/client";
import { createUserWithPassword } from "../apps/panel/src/lib/users";
import { E2E_DATABASE_URL, EMAIL_OUTBOX, PANEL_URL } from "./support/env";

async function freshUser() {
  const credentials = {
    email: `forgot-${randomUUID()}@example.com`,
    password: "e2e-forgot-password",
  };
  const { db, sql } = createDatabase(E2E_DATABASE_URL);
  try {
    await createUserWithPassword(db, { name: "Esquecida", ...credentials });
  } finally {
    await sql.end();
  }
  return credentials;
}

async function linkSentTo(email: string): Promise<string> {
  const content = await readFile(EMAIL_OUTBOX, "utf8").catch(() => "");
  const message = content
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line) as { to: string; text: string })
    .findLast((item) => item.to === email);
  return /(http\S+redefinir-senha\?token=\S+)/.exec(message?.text ?? "")?.[1] ?? "";
}

/** Scoped to the form: Next's route announcer also has role=alert. */
const resetForm = (page: Page) => page.getByRole("form", { name: "Criar nova senha" });

async function panelLogin(page: Page, email: string, password: string) {
  await page.getByLabel("E-mail").fill(email);
  await page.getByLabel("Senha").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
}

test("a user who forgot the password gets a link by e-mail and sets a new one", async ({
  page,
}) => {
  const user = await freshUser();
  await page.goto(`${PANEL_URL}/entrar`);
  await page.getByRole("link", { name: "Esqueci minha senha" }).click();
  await expect(page).toHaveURL(`${PANEL_URL}/recuperar-senha`);

  await page.getByLabel("E-mail").fill(user.email);
  await page.getByRole("button", { name: "Enviar link" }).click();
  await expect(page.getByRole("status")).toContainText("Se o e-mail estiver cadastrado");

  let link = "";
  await expect.poll(async () => (link = await linkSentTo(user.email))).not.toBe("");
  expect(link.startsWith(`${PANEL_URL}/redefinir-senha?token=`)).toBe(true);

  await page.goto(link);
  await page.getByLabel("Nova senha", { exact: true }).fill("minha-senha-nova-123");
  await page.getByLabel("Repita a nova senha").fill("outra-coisa-qualquer");
  await page.getByRole("button", { name: "Salvar nova senha" }).click();
  await expect(resetForm(page).getByRole("alert")).toHaveText("As duas senhas não são iguais.");

  await page.getByLabel("Nova senha", { exact: true }).fill("minha-senha-nova-123");
  await page.getByLabel("Repita a nova senha").fill("minha-senha-nova-123");
  await page.getByRole("button", { name: "Salvar nova senha" }).click();
  await expect(page).toHaveURL(`${PANEL_URL}/entrar?senha=redefinida`);
  await expect(page.getByRole("form", { name: "Entrar no painel" }).getByRole("status")).toHaveText(
    "Senha redefinida. Entre com a nova senha.",
  );

  await panelLogin(page, user.email, "minha-senha-nova-123");
  await expect(page).toHaveURL(`${PANEL_URL}/sites`);

  // The link works only once.
  await page.context().clearCookies();
  await page.goto(link);
  await page.getByLabel("Nova senha", { exact: true }).fill("mais-uma-senha-456");
  await page.getByLabel("Repita a nova senha").fill("mais-uma-senha-456");
  await page.getByRole("button", { name: "Salvar nova senha" }).click();
  await expect(resetForm(page).getByRole("alert")).toHaveText(
    "Este link expirou ou já foi usado. Peça um novo.",
  );
  await expect(page.getByRole("link", { name: "Pedir um novo link" })).toBeVisible();
});

test("the reset page without a token asks for a new link", async ({ page }) => {
  await page.goto(`${PANEL_URL}/redefinir-senha`);
  await expect(resetForm(page).getByRole("alert")).toHaveText(
    "Este link expirou ou já foi usado. Peça um novo.",
  );
});

test("an unknown e-mail gets the same answer", async ({ page }) => {
  await page.goto(`${PANEL_URL}/recuperar-senha`);
  await page.getByLabel("E-mail").fill(`ninguem-${randomUUID()}@example.com`);
  await page.getByRole("button", { name: "Enviar link" }).click();
  await expect(page.getByRole("status")).toContainText("Se o e-mail estiver cadastrado");
});
