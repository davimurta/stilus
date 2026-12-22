import { expect, test, type Page } from "@playwright/test";
import { createClient, createEditor, totpCode, totpStep } from "../packages/store/src/index";
import { DB_SITE_URL, SITE_DATABASE_URL, SITE_DB_TITLE } from "./support/env";

// The example site with its own database: texts, a full two-factor login and editing, no panel.
test.describe.configure({ mode: "serial" });
test.use({ baseURL: DB_SITE_URL });

const EMAIL = "dona@site.test";
const NEW_PASSWORD = "nova senha da dona do site";
let temporaryPassword = "";
let authenticatorKey = "";
let lastStep = 0;

/** A code the server has not seen yet: codes are single-use, so wait for a new step if needed. */
async function freshCode(): Promise<string> {
  for (;;) {
    const current = totpStep(new Date());
    const step = Math.max(current, lastStep + 1);
    if (step <= current + 1) {
      lastStep = step;
      return totpCode(authenticatorKey, step);
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

test.beforeAll(async () => {
  const sql = createClient(SITE_DATABASE_URL, { max: 1 });
  try {
    await sql`DELETE FROM stilus.editors WHERE email = ${EMAIL}`;
    temporaryPassword =
      (await createEditor(sql, { email: EMAIL, role: "owner" })).temporaryPassword ?? "";
  } finally {
    await sql.end();
  }
});

const toolbar = (page: Page) => page.getByRole("toolbar", { name: "Edição de textos" });

async function enterPassword(page: Page, password: string) {
  await page.goto("/editar");
  await page.getByLabel("E-mail").fill(EMAIL);
  await page.getByLabel("Senha", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByRole("heading", { name: "Verificação em duas etapas" })).toBeVisible();
}

test("pages show the texts stored in the site's own database", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(SITE_DB_TITLE);
});

test("first login: new password, authenticator and recovery codes", async ({ page, context }) => {
  await enterPassword(page, temporaryPassword);
  await expect(page.getByRole("img", { name: "QR code para o app autenticador" })).toBeVisible();
  authenticatorKey = ((await page.locator(".stilus-login__key").textContent()) ?? "").replace(
    /\s/g,
    "",
  );
  expect(authenticatorKey).toMatch(/^[A-Z2-7]{32}$/);
  // No session before the second factor.
  expect((await context.cookies()).map((cookie) => cookie.name)).not.toContain("stilus_session");

  await page.getByLabel("Nova senha", { exact: true }).fill(NEW_PASSWORD);
  await page.getByLabel("Repita a nova senha").fill(NEW_PASSWORD);
  await page.getByLabel("Código do app").fill(await freshCode());
  await page.getByRole("button", { name: "Confirmar" }).click();

  await expect(
    page.getByRole("heading", { name: "Guarde seus códigos de recuperação" }),
  ).toBeVisible();
  await expect(
    page.getByRole("list", { name: "Guarde seus códigos de recuperação" }).getByRole("listitem"),
  ).toHaveCount(10);
  await page.getByLabel("Guardei os códigos em um lugar seguro").check();
  await page.getByRole("button", { name: "Continuar" }).click();

  await expect(page).toHaveURL(`${DB_SITE_URL}/`);
  await expect(toolbar(page)).toBeVisible();
  const session = (await context.cookies()).find((cookie) => cookie.name === "stilus_session");
  expect(session).toMatchObject({ httpOnly: true, sameSite: "Strict" });
});

test("later logins ask for the code; a wrong one is refused", async ({ page }) => {
  await enterPassword(page, NEW_PASSWORD);
  await expect(page.getByRole("img", { name: "QR code para o app autenticador" })).toHaveCount(0);
  await expect(page.getByLabel("Nova senha", { exact: true })).toHaveCount(0);

  await page.getByLabel("Código do app").fill("000000");
  await page.getByRole("button", { name: "Confirmar" }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText(
    "Código incorreto. Confira o app autenticador e tente de novo.",
  );

  await page.getByLabel("Código do app").fill(await freshCode());
  await page.getByRole("button", { name: "Confirmar" }).click();
  await expect(page).toHaveURL(`${DB_SITE_URL}/`);
  await expect(toolbar(page)).toBeVisible();

  await toolbar(page).getByRole("button", { name: "Sair" }).click();
  await expect(toolbar(page)).toHaveCount(0);
  const names = (await page.context().cookies()).map((cookie) => cookie.name);
  expect(names).not.toContain("stilus_session");
  expect(names).not.toContain("stilus_edit");
});

test("a wrong password never reaches the second step", async ({ page }) => {
  await page.goto("/editar");
  await page.getByLabel("E-mail").fill(EMAIL);
  await page.getByLabel("Senha", { exact: true }).fill("senha errada demais");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.locator("form").getByRole("alert")).toHaveText("E-mail ou senha incorretos.");
  await expect(page.getByRole("heading", { name: "Entrar para editar" })).toBeVisible();
});

const HOURS = 'p[data-stilus-key="contact.hours"]';
const HOURS_DEFAULT = "Horário: segunda a sexta, das 8h às 18h";

test("an editor saves a text into the static HTML and undoes it back to the default", async ({
  page,
}) => {
  await enterPassword(page, NEW_PASSWORD);
  await page.getByLabel("Código do app").fill(await freshCode());
  await page.getByRole("button", { name: "Confirmar" }).click();
  await expect(toolbar(page)).toBeVisible();

  await page.goto("/contato");
  const hours = page.locator(HOURS);
  await hours.click();
  await page.keyboard.type("Horário: todos os dias, das 7h às 22h");
  const [saved] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/stilus/save")),
    page.keyboard.press("Enter"),
  ]);
  expect(saved.status()).toBe(200);
  await page.waitForEvent("load");
  await expect(hours).toHaveText("Horário: todos os dias, das 7h às 22h");

  // Anonymous visitors get the new text in the cached HTML, with no Stilus request at all.
  const html = await page.request.get(`${DB_SITE_URL}/contato`, { headers: { cookie: "" } });
  expect(await html.text()).toContain(">Horário: todos os dias, das 7h às 22h</p>");

  const [undone] = await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/api/stilus/undo")),
    toolbar(page).getByRole("button", { name: "Desfazer" }).click(),
  ]);
  expect(undone.status()).toBe(200);
  await page.waitForEvent("load");
  await expect(hours).toHaveText(HOURS_DEFAULT);
});

test("an edit without a session is refused", async ({ request }) => {
  const response = await request.post(`${DB_SITE_URL}/api/stilus/save`, {
    data: { key: "contact.hours", value: "Invasão" },
    headers: { origin: DB_SITE_URL },
  });
  expect(response.status()).toBe(401);
});
