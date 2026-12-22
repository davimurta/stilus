import type { Queryable } from "../client.js";

export type ActivityInput = {
  editorId?: string | null;
  action: string;
  detail?: Record<string, unknown>;
  ip?: string | null;
  userAgent?: string | null;
};

/** Audit trail. Never pass passwords, codes or tokens in `detail`. */
export async function logActivity(sql: Queryable, input: ActivityInput): Promise<void> {
  await sql`
    INSERT INTO stilus.activity (editor_id, action, detail, ip, user_agent)
    VALUES (
      ${input.editorId ?? null},
      ${input.action},
      ${sql.json((input.detail ?? {}) as Parameters<Queryable["json"]>[0])},
      ${input.ip ?? null},
      ${input.userAgent?.slice(0, 400) ?? null}
    )`;
}
