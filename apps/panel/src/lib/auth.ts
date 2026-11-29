import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { bearer } from "better-auth/plugins";
import { headers } from "next/headers";
import { z } from "zod";
import { getDb } from "../db/client";
import { activityLog, accounts, sessions, users, verifications } from "../db/schema";
import { MIN_PASSWORD_LENGTH } from "./admin";
import { sendEmail } from "./email";
import { hashPassword, verifyPassword } from "./passwords";
import { RESET_TOKEN_TTL_SECONDS, resetPasswordEmail, resetPasswordUrl } from "./password-reset";

const envSchema = z.object({
  BETTER_AUTH_SECRET: z.string().min(32),
  BETTER_AUTH_URL: z.url().optional(),
});

function createAuth() {
  const env = envSchema.parse(process.env);
  return betterAuth({
    secret: env.BETTER_AUTH_SECRET,
    ...(env.BETTER_AUTH_URL ? { baseURL: env.BETTER_AUTH_URL } : {}),
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: { user: users, session: sessions, account: accounts, verification: verifications },
    }),
    user: { modelName: "user" },
    emailAndPassword: {
      enabled: true,
      // Accounts are created by an admin (seed now, panel later). No public sign-up.
      disableSignUp: true,
      password: { hash: hashPassword, verify: verifyPassword },
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: 256,
      // Forgot password: a one-time link to the panel's /redefinir-senha, valid for 1 hour.
      resetPasswordTokenExpiresIn: RESET_TOKEN_TTL_SECONDS,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, token }) => {
        const panelUrl = env.BETTER_AUTH_URL;
        if (!panelUrl) {
          console.error("[stilus] password reset e-mail not sent: BETTER_AUTH_URL is not set.");
          return;
        }
        await sendEmail(
          resetPasswordEmail({
            to: user.email,
            name: user.name,
            url: resetPasswordUrl(panelUrl, token),
          }),
        );
      },
      onPasswordReset: async ({ user }) => {
        await getDb()
          .insert(activityLog)
          .values({ userId: user.id, action: "auth.password_reset" });
      },
    },
    session: { expiresIn: 60 * 60 * 24 * 7 },
    advanced: { database: { generateId: "uuid" } },
    // Sites relay sessions as `Authorization: Bearer <token>`. The panel itself uses cookies,
    // set from Server Actions by nextCookies() (must be the last plugin).
    plugins: [bearer(), nextCookies()],
  });
}

type Auth = ReturnType<typeof createAuth>;
let instance: Auth | undefined;

/** Lazily created so importing a route never needs the env at build time. */
export function getAuth(): Auth {
  instance ??= createAuth();
  return instance;
}

export type AuthenticatedUser = { id: string; name: string; email: string };

/** The user behind `Authorization: Bearer <session token>`, or null. */
export async function getUserFromRequest(request: Request): Promise<AuthenticatedUser | null> {
  const authorization = request.headers.get("authorization");
  if (!authorization) return null;
  const session = await getAuth().api.getSession({
    headers: new Headers({ authorization }),
  });
  if (!session) return null;
  return { id: session.user.id, name: session.user.name, email: session.user.email };
}

/** The user logged in to the panel (cookie session), or null. For Server Components/Actions. */
export async function getPanelUser(): Promise<AuthenticatedUser | null> {
  // Read the request first: it marks the page as dynamic before any env is needed,
  // so `next build` never prerenders panel pages.
  const requestHeaders = await headers();
  const session = await getAuth().api.getSession({ headers: requestHeaders });
  if (!session) return null;
  return { id: session.user.id, name: session.user.name, email: session.user.email };
}
