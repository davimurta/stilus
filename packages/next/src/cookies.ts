/** httpOnly cookie with the editor's session token (never readable by page scripts). */
export const SESSION_COOKIE = "stilus_session";
/** Readable flag that only turns the editor UI on. Grants nothing by itself. */
export const EDIT_FLAG_COOKIE = "stilus_edit";

export const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 7;

export function readCookie(request: Request, name: string): string | null {
  const header = request.headers.get("cookie");
  if (!header) return null;
  for (const part of header.split(";")) {
    const [rawName, ...rest] = part.trim().split("=");
    if (rawName === name) {
      try {
        return decodeURIComponent(rest.join("="));
      } catch {
        return null;
      }
    }
  }
  return null;
}

function isHttps(request: Request): boolean {
  const forwarded = request.headers.get("x-forwarded-proto");
  if (forwarded) return forwarded.split(",")[0]?.trim() === "https";
  return new URL(request.url).protocol === "https:";
}

function serialize(
  request: Request,
  name: string,
  value: string,
  {
    httpOnly,
    maxAge,
    sameSite = "Lax",
  }: { httpOnly: boolean; maxAge: number; sameSite?: "Lax" | "Strict" },
): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    "Path=/",
    `SameSite=${sameSite}`,
    `Max-Age=${maxAge}`,
  ];
  if (httpOnly) parts.push("HttpOnly");
  if (isHttps(request)) parts.push("Secure");
  return parts.join("; ");
}

export function sessionCookies(request: Request, token: string): string[] {
  return [
    serialize(request, SESSION_COOKIE, token, { httpOnly: true, maxAge: SESSION_MAX_AGE_SECONDS }),
    serialize(request, EDIT_FLAG_COOKIE, "1", { httpOnly: false, maxAge: SESSION_MAX_AGE_SECONDS }),
  ];
}

export function clearedCookies(request: Request): string[] {
  return [
    serialize(request, SESSION_COOKIE, "", { httpOnly: true, maxAge: 0 }),
    serialize(request, EDIT_FLAG_COOKIE, "", { httpOnly: false, maxAge: 0 }),
  ];
}

// Site database mode (0.3.0): see docs/decisions/0013-editor-login-security.md.

/** 24 hours, the absolute session limit. */
export const DATABASE_SESSION_MAX_AGE_SECONDS = 24 * 60 * 60;
export const CHALLENGE_MAX_AGE_SECONDS = 5 * 60;

/**
 * `__Host-` cookies are bound to the exact host, https and Path=/, so a subdomain or plain http
 * can never set or read them. Local http development uses the bare name.
 */
export function hostCookieName(request: Request, base: string): string {
  return isHttps(request) ? `__Host-${base}` : base;
}

export const sessionCookieName = (request: Request) => hostCookieName(request, "stilus_session");
export const challengeCookieName = (request: Request) =>
  hostCookieName(request, "stilus_challenge");

export function challengeCookie(request: Request, token: string): string {
  return serialize(request, challengeCookieName(request), token, {
    httpOnly: true,
    maxAge: CHALLENGE_MAX_AGE_SECONDS,
    sameSite: "Strict",
  });
}

export function clearedChallengeCookie(request: Request): string {
  return serialize(request, challengeCookieName(request), "", {
    httpOnly: true,
    maxAge: 0,
    sameSite: "Strict",
  });
}

export function databaseSessionCookies(request: Request, token: string, maxAge: number): string[] {
  return [
    serialize(request, sessionCookieName(request), token, {
      httpOnly: true,
      maxAge,
      sameSite: "Strict",
    }),
    serialize(request, EDIT_FLAG_COOKIE, "1", { httpOnly: false, maxAge }),
    clearedChallengeCookie(request),
  ];
}

export function clearedDatabaseCookies(request: Request): string[] {
  return [
    serialize(request, sessionCookieName(request), "", {
      httpOnly: true,
      maxAge: 0,
      sameSite: "Strict",
    }),
    serialize(request, EDIT_FLAG_COOKIE, "", { httpOnly: false, maxAge: 0 }),
    clearedChallengeCookie(request),
  ];
}
