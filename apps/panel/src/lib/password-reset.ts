import { and, count, eq, gte } from "drizzle-orm";
import type { Database } from "../db/client";
import { activityLog } from "../db/schema";
import type { Email } from "./email";

export const RESET_TOKEN_TTL_SECONDS = 60 * 60;
export const MAX_RESET_REQUESTS = 3;
export const RESET_WINDOW_MS = 15 * 60 * 1000;
const ACTION = "auth.reset_requested";

const detailFor = (email: string) => JSON.stringify({ email: email.toLowerCase() });

/** The page that receives the link: `/redefinir-senha?token=…` on the panel. */
export function resetPasswordUrl(panelUrl: string, token: string): string {
  return `${panelUrl.replace(/\/$/, "")}/redefinir-senha?token=${encodeURIComponent(token)}`;
}

export function resetPasswordEmail(input: { to: string; name: string; url: string }): Email {
  const minutes = RESET_TOKEN_TTL_SECONDS / 60;
  const text = [
    `Olá, ${input.name}.`,
    "",
    "Recebemos um pedido para redefinir a sua senha do Stilus. Para criar uma nova senha, abra o link:",
    input.url,
    "",
    `O link vale por ${minutes} minutos e funciona uma única vez.`,
    "Se você não pediu, ignore este e-mail: a sua senha continua a mesma.",
  ].join("\n");
  const escape = (value: string) => value.replace(/[&<>"']/g, (char) => `&#${char.charCodeAt(0)};`);
  const html = `<!doctype html><html lang="pt-BR"><body style="margin:0;padding:24px;background:#f6f5f0;font-family:system-ui,-apple-system,'Segoe UI',sans-serif;color:#1d1d1f">
<div style="max-width:480px;margin:0 auto;background:#fff;border:1px solid #e6e4dc;border-radius:16px;padding:32px">
<p style="margin:0 0 16px;font-weight:700;color:#2f5d50">Stilus</p>
<h1 style="margin:0 0 12px;font-size:20px">Redefinir senha</h1>
<p style="margin:0 0 16px">Olá, ${escape(input.name)}. Recebemos um pedido para redefinir a sua senha do Stilus.</p>
<p style="margin:0 0 24px"><a href="${escape(input.url)}" style="display:inline-block;padding:12px 20px;background:#2f5d50;color:#fff;border-radius:10px;text-decoration:none;font-weight:600">Criar nova senha</a></p>
<p style="margin:0 0 8px;font-size:14px;color:#5f6368">O link vale por ${minutes} minutos e funciona uma única vez.</p>
<p style="margin:0;font-size:14px;color:#5f6368">Se você não pediu, ignore este e-mail: a sua senha continua a mesma.</p>
</div></body></html>`;
  return { to: input.to, subject: "Redefinir sua senha do Stilus", text, html };
}

/**
 * Reset requests are counted per e-mail (existing or not) in activity_log, so nobody can flood an
 * inbox. The answer is the same whether the e-mail exists or not.
 */
export async function isResetBlocked(db: Database, email: string, now = new Date()) {
  const since = new Date(now.getTime() - RESET_WINDOW_MS);
  const [row] = await db
    .select({ requests: count() })
    .from(activityLog)
    .where(
      and(
        eq(activityLog.action, ACTION),
        eq(activityLog.detail, detailFor(email)),
        gte(activityLog.createdAt, since),
      ),
    );
  return (row?.requests ?? 0) >= MAX_RESET_REQUESTS;
}

export async function recordResetRequest(db: Database, email: string) {
  await db.insert(activityLog).values({ action: ACTION, detail: detailFor(email) });
}
