import {
  EditorExistsError,
  EditorNotFoundError,
  StoreNotMigratedError,
  createClient,
  createEditor,
  listEditors,
  resetEditorAccess,
  type Role,
} from "@davimurta/stilus-store";
import type { Io } from "./run.js";

const USAGE = `Usage:
  stilus editor add --email <email> [--role owner|editor]
  stilus editor reset --email <email> [--two-factor]
  stilus editor list`;

function option(args: string[], name: string): string | undefined {
  const index = args.indexOf(`--${name}`);
  if (index >= 0) return args[index + 1];
  const inline = args.find((arg) => arg.startsWith(`--${name}=`));
  return inline?.slice(name.length + 3);
}

/** Options for tests: a cheaper scrypt cost. */
export type EditorCommandOptions = { passwordCost?: number };

/** `stilus editor …`: manages the editors of the site's own database (needs STILUS_DATABASE_URL). */
export async function runEditor(
  args: string[],
  io: Io,
  { passwordCost }: EditorCommandOptions = {},
): Promise<number> {
  const [action, ...rest] = args;
  if (action !== "add" && action !== "reset" && action !== "list") {
    io.err(USAGE);
    return 1;
  }
  const url = io.env.STILUS_DATABASE_URL;
  if (!url) {
    io.err("Missing STILUS_DATABASE_URL (the site's Postgres, in .env.local or the environment).");
    return 1;
  }
  const email = option(rest, "email");
  if (action !== "list" && !email) {
    io.err(USAGE);
    return 1;
  }
  const role = option(rest, "role") ?? "editor";
  if (role !== "owner" && role !== "editor") {
    io.err("--role must be owner or editor.");
    return 1;
  }
  const cost = passwordCost ? { passwordCost } : {};

  let sql;
  try {
    sql = createClient(url, { max: 1 });
  } catch (error) {
    io.err(error instanceof Error ? error.message : String(error));
    return 1;
  }
  try {
    if (action === "list") {
      const editors = await listEditors(sql);
      if (editors.length === 0)
        io.out("No editors yet. Create one with: stilus editor add --email …");
      for (const editor of editors) {
        const flags = [
          editor.role,
          editor.twoFactor ? "2FA on" : "2FA not set up",
          editor.disabledAt ? "disabled" : null,
          editor.lastLoginAt ? `last login ${editor.lastLoginAt.toISOString()}` : "never logged in",
        ].filter(Boolean);
        io.out(`${editor.email}  (${flags.join(", ")})`);
      }
      return 0;
    }

    const temporaryPassword =
      action === "add"
        ? (await createEditor(sql, { email: email ?? "", role: role as Role }, cost))
            .temporaryPassword
        : (
            await resetEditorAccess(
              sql,
              { email: email ?? "", twoFactor: rest.includes("--two-factor") },
              cost,
            )
          ).temporaryPassword;

    io.out(action === "add" ? `Editor created: ${email} (${role})` : `Access reset: ${email}`);
    if (action === "reset") {
      io.out(
        rest.includes("--two-factor")
          ? "Sessions ended. The authenticator was removed: it is set up again at the next login."
          : "Sessions ended. The authenticator was kept.",
      );
    }
    io.out("");
    io.out(`Temporary password: ${temporaryPassword}`);
    io.out("");
    io.out("It is shown only now. Send it privately; it must be changed at the first login,");
    io.out("together with setting up an authenticator app.");
    return 0;
  } catch (error) {
    if (
      error instanceof EditorExistsError ||
      error instanceof EditorNotFoundError ||
      error instanceof StoreNotMigratedError
    ) {
      io.err(error.message);
    } else if ((error as { code?: string }).code === "42P01") {
      io.err(new StoreNotMigratedError().message);
    } else {
      io.err(`Failed: ${error instanceof Error ? error.message : String(error)}`);
    }
    return 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}
