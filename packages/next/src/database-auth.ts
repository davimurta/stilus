import "server-only";
import {
  completeLogin,
  createSecretBox,
  endSession,
  getEnrollment,
  startLogin,
  validateSession,
  type AuthOptions,
  type CompleteLoginError,
  type RequestContext,
  type Sql,
} from "@davimurta/stilus-store";
import { encode } from "uqr";
import { z } from "zod";
import type { AuthConfig } from "./config.js";
import {
  challengeCookie,
  challengeCookieName,
  clearedChallengeCookie,
  clearedDatabaseCookies,
  databaseSessionCookies,
  readCookie,
  sessionCookieName,
} from "./cookies.js";
import { getSql } from "./database-texts.js";

const MAX_BODY_BYTES = 16 * 1024;

export type DatabaseRouteOptions = {
  /** Tests: a fixed clock and a cheaper scrypt cost. */
  now?: () => Date;
  passwordCost?: number;
  sql?: Sql;
};

export function json(body: unknown, status = 200, cookies: string[] = []): Response {
  const headers = new Headers({ "content-type": "application/json", "cache-control": "no-store" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return new Response(JSON.stringify(body), { status, headers });
}

export function error(status: number, code: string, message: string, cookies: string[] = []) {
  return json({ error: { code, message } }, status, cookies);
}

/** Best-effort client IP: hosts like Vercel and Railway set these headers themselves. */
export function clientIp(request: Request): string | null {
  const raw =
    request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0];
  const ip = raw?.trim();
  return ip && ip.length <= 64 ? ip : null;
}

function requestContext(request: Request): RequestContext {
  return { ip: clientIp(request), userAgent: request.headers.get("user-agent") };
}

export async function readBody<T extends z.ZodType>(request: Request, schema: T) {
  const raw = await request.text();
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) return null;
  try {
    const parsed = schema.safeParse(JSON.parse(raw));
    return parsed.success ? (parsed.data as z.infer<T>) : null;
  } catch {
    return null;
  }
}

const loginSchema = z.object({
  email: z.string().min(1).max(320),
  password: z.string().min(1).max(256),
});
const verifySchema = z.object({
  code: z.string().min(1).max(32),
  newPassword: z.string().max(512).optional(),
});

const INVALID_CREDENTIALS = "E-mail ou senha incorretos.";
const TOO_MANY = "Muitas tentativas. Aguarde alguns minutos e tente de novo.";
const EXPIRED = "O login expirou. Entre de novo com e-mail e senha.";

const verifyErrors: Record<CompleteLoginError, [number, string]> = {
  challenge_expired: [401, EXPIRED],
  too_many_attempts: [429, TOO_MANY],
  enrollment_required: [409, "Configure o app autenticador antes de confirmar o código."],
  invalid_code: [401, "Código incorreto. Confira o app autenticador e tente de novo."],
  password_required: [400, "Crie uma nova senha para continuar."],
  too_short: [400, "A nova senha precisa ter pelo menos 12 caracteres."],
  too_long: [400, "A nova senha pode ter no máximo 128 caracteres."],
  same_as_email: [400, "A nova senha não pode ser igual ao e-mail."],
};

/** The editor behind the request's session cookie, or null. */
export async function sessionEditor(
  request: Request,
  config: AuthConfig,
  options: DatabaseRouteOptions = {},
) {
  const token = readCookie(request, sessionCookieName(request));
  if (!token) return null;
  const sql = options.sql ?? getSql(config.databaseUrl);
  return validateSession(sql, token, options.now ? { now: options.now } : {});
}

/** QR modules as rows of "1"/"0": the browser draws them, so no markup crosses the wire. */
export const qrRows = (uri: string): string[] =>
  encode(uri, { ecc: "M", border: 0 }).data.map((row) =>
    row.map((dark) => (dark ? "1" : "0")).join(""),
  );

/** The name shown in the authenticator app. */
export const issuerFor = (request: Request) => `Stilus (${new URL(request.url).host})`;

/**
 * Login, two factors, session and logout against the site's own database (0013). The caller has
 * already checked the method, the Origin (CSRF) and the JSON content type.
 */
export async function handleDatabaseAuth(
  action: string,
  request: Request,
  config: AuthConfig,
  options: DatabaseRouteOptions = {},
): Promise<Response | null> {
  const sql = options.sql ?? getSql(config.databaseUrl);
  const auth: AuthOptions = {
    secretBox: createSecretBox(config.secret),
    ...(options.now ? { now: options.now } : {}),
    ...(options.passwordCost ? { passwordCost: options.passwordCost } : {}),
  };
  const ctx = requestContext(request);

  if (action === "login") {
    const body = await readBody(request, loginSchema);
    if (!body) return error(400, "invalid_request", "Informe e-mail e senha.");
    const result = await startLogin(sql, body, ctx, auth);
    if (!result.ok) {
      return result.error === "too_many_attempts"
        ? error(429, result.error, TOO_MANY)
        : error(401, result.error, INVALID_CREDENTIALS);
    }
    return json({ step: result.step, mustChangePassword: result.mustChangePassword }, 200, [
      challengeCookie(request, result.challengeToken),
    ]);
  }

  if (action === "login/enroll") {
    const token = readCookie(request, challengeCookieName(request));
    if (!token) return error(401, "challenge_expired", EXPIRED);
    const result = await getEnrollment(sql, token, { issuer: issuerFor(request) }, auth);
    if (!result.ok) {
      return result.error === "already_enrolled"
        ? error(409, result.error, "O app autenticador já está configurado.")
        : error(401, result.error, EXPIRED, [clearedChallengeCookie(request)]);
    }
    return json({
      secret: result.secret,
      uri: result.uri,
      qr: qrRows(result.uri),
      email: result.email,
    });
  }

  if (action === "login/verify") {
    const token = readCookie(request, challengeCookieName(request));
    if (!token) return error(401, "challenge_expired", EXPIRED);
    const body = await readBody(request, verifySchema);
    if (!body) return error(400, "invalid_request", "Informe o código do app autenticador.");
    const result = await completeLogin(
      sql,
      { challengeToken: token, code: body.code, newPassword: body.newPassword },
      ctx,
      auth,
    );
    if (!result.ok) {
      const [status, message] = verifyErrors[result.error];
      const ended = result.error === "challenge_expired" || result.error === "too_many_attempts";
      return error(status, result.error, message, ended ? [clearedChallengeCookie(request)] : []);
    }
    const maxAge = Math.max(
      0,
      Math.floor((result.expiresAt.getTime() - (options.now?.() ?? new Date()).getTime()) / 1000),
    );
    return json(
      {
        editor: { email: result.editor.email, role: result.editor.role },
        method: result.method,
        recoveryCodes: result.recoveryCodes,
        recoveryCodesLeft: result.recoveryCodesLeft,
      },
      200,
      databaseSessionCookies(request, result.sessionToken, maxAge),
    );
  }

  if (action === "logout") {
    const token = readCookie(request, sessionCookieName(request));
    if (token) await endSession(sql, token, ctx);
    return json({ ok: true }, 200, clearedDatabaseCookies(request));
  }

  if (action === "session") {
    const editor = await sessionEditor(request, config, options);
    if (!editor) {
      return error(
        401,
        "unauthorized",
        "Entre novamente para editar.",
        clearedDatabaseCookies(request),
      );
    }
    return json({ editor: { email: editor.email, role: editor.role } });
  }

  return null;
}
