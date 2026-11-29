import { appendFile } from "node:fs/promises";

export type Email = { to: string; subject: string; text: string; html: string };

export type EmailResult = { sent: true } | { sent: false; reason: string };

export type EmailEnv = Partial<
  Record<"RESEND_API_KEY" | "EMAIL_FROM" | "EMAIL_OUTBOX_FILE", string>
>;

const RESEND_URL = "https://api.resend.com/emails";
const DEFAULT_FROM = "Stilus <onboarding@resend.dev>";

/**
 * Sends an e-mail through Resend (RESEND_API_KEY, EMAIL_FROM). Without a key it writes the e-mail
 * to EMAIL_OUTBOX_FILE (one JSON per line; development and e2e tests), or only logs that nothing
 * was sent. Never throws: callers answer the same way whether the e-mail went out or not.
 */
export async function sendEmail(
  email: Email,
  env: EmailEnv = process.env as EmailEnv,
): Promise<EmailResult> {
  try {
    if (env.RESEND_API_KEY) {
      const response = await fetch(RESEND_URL, {
        method: "POST",
        headers: {
          authorization: `Bearer ${env.RESEND_API_KEY}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({ from: env.EMAIL_FROM || DEFAULT_FROM, ...email }),
        signal: AbortSignal.timeout(10_000),
      });
      if (response.ok) return { sent: true };
      const reason = `Resend answered ${response.status}`;
      console.error(`[stilus] e-mail not sent: ${reason}`);
      return { sent: false, reason };
    }
    if (env.EMAIL_OUTBOX_FILE) {
      await appendFile(env.EMAIL_OUTBOX_FILE, `${JSON.stringify(email)}\n`);
      return { sent: true };
    }
    console.warn("[stilus] e-mail not sent: RESEND_API_KEY is not set.");
    return { sent: false, reason: "not configured" };
  } catch (error) {
    console.error("[stilus] e-mail not sent", error);
    return { sent: false, reason: "error" };
  }
}
