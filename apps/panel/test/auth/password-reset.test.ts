import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { activityLog, sessions } from "@/db/schema";
import { getAuth } from "@/lib/auth";
import {
  isResetBlocked,
  MAX_RESET_REQUESTS,
  recordResetRequest,
  RESET_WINDOW_MS,
} from "@/lib/password-reset";
import { createUser, db, login, TEST_PASSWORD } from "../helpers";

let dir: string;
let outbox: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), "stilus-reset-"));
  outbox = join(dir, "outbox.jsonl");
  process.env.EMAIL_OUTBOX_FILE = outbox;
});

afterEach(async () => {
  delete process.env.EMAIL_OUTBOX_FILE;
  await rm(dir, { recursive: true, force: true });
});

async function sentEmails(): Promise<{ to: string; text: string; html: string }[]> {
  const content = await readFile(outbox, "utf8").catch(() => "");
  return content
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
}

const tokenFrom = (text: string) => /redefinir-senha\?token=([^\s]+)/.exec(text)?.[1] ?? "";

describe("password reset", () => {
  it("e-mails a one-time link that sets a new password and ends every session", async () => {
    const user = await createUser("reset@example.com");
    await login("reset@example.com");

    await getAuth().api.requestPasswordReset({ body: { email: "reset@example.com" } });

    const [email] = await sentEmails();
    expect(email?.to).toBe("reset@example.com");
    expect(email?.text).toContain("http://panel.test/redefinir-senha?token=");
    const token = decodeURIComponent(tokenFrom(email?.text ?? ""));
    expect(token.length).toBeGreaterThan(10);

    await getAuth().api.resetPassword({ body: { token, newPassword: "uma-senha-nova-123" } });

    expect(await login("reset@example.com", "uma-senha-nova-123")).toEqual(expect.any(String));
    await expect(login("reset@example.com", TEST_PASSWORD)).rejects.toThrow();
    const remaining = await db().select().from(sessions).where(eq(sessions.userId, user.id));
    expect(remaining).toHaveLength(1); // only the login made after the reset
    const logged = await db().select().from(activityLog).where(eq(activityLog.userId, user.id));
    expect(logged.map((row) => row.action)).toContain("auth.password_reset");

    // The link works once.
    await expect(
      getAuth().api.resetPassword({ body: { token, newPassword: "outra-senha-nova-456" } }),
    ).rejects.toThrow();
  });

  it("sends nothing for an unknown e-mail, with the same answer", async () => {
    const result = await getAuth().api.requestPasswordReset({
      body: { email: "ninguem@example.com" },
    });
    expect(result).toMatchObject({ status: true });
    expect(await sentEmails()).toEqual([]);
  });

  it("refuses a password shorter than 12 characters", async () => {
    await createUser("short@example.com");
    await getAuth().api.requestPasswordReset({ body: { email: "short@example.com" } });
    const token = decodeURIComponent(tokenFrom((await sentEmails())[0]?.text ?? ""));
    await expect(
      getAuth().api.resetPassword({ body: { token, newPassword: "curta" } }),
    ).rejects.toThrow();
  });

  it("limits requests per e-mail in a 15-minute window", async () => {
    const now = new Date();
    for (let index = 0; index < MAX_RESET_REQUESTS; index += 1) {
      expect(await isResetBlocked(db(), "Flood@Example.com", now)).toBe(false);
      await recordResetRequest(db(), "flood@example.com");
    }
    expect(await isResetBlocked(db(), "flood@example.com", now)).toBe(true);
    const later = new Date(now.getTime() + RESET_WINDOW_MS + 1000);
    expect(await isResetBlocked(db(), "flood@example.com", later)).toBe(false);
  });
});
