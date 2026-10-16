import { parseArgs } from "node:util";
import * as z from "zod";

export const ADMIN_PASSWORD_MIN = 12;
/** Better Auth's default maxPasswordLength. */
export const ADMIN_PASSWORD_MAX = 128;

export const USAGE = `Create a NextShop admin account (role "admin").

Usage:
  node dist/scripts/create-admin.js --email <email> --name <name> [--password-stdin]
  npm run admin:create -- --email <email> --name <name>          (local, from services/auth-service)

Options:
  --email <email>      The admin's email address (lower-cased).
  --name <name>        Display name, e.g. "Debjoy Mitra".
  --password-stdin     Read the password from the first line of stdin instead of prompting.
                       For scripted local setup and e2e only, e.g. printf '%s\\n' "$PW" | ... --password-stdin
  -h, --help           Show this help.

Without --password-stdin the password is asked for twice in a hidden prompt (at least ${ADMIN_PASSWORD_MIN} characters).
There is deliberately no --password flag: it would end up in shell history and Session Manager logs.

Exit codes: 0 created, 1 failed, 2 bad input, 3 an account with that email already exists.`;

export type CreateAdminArgs = { email: string; name: string; passwordStdin: boolean };

export type ParsedArgs = { kind: "help" } | { kind: "ok"; args: CreateAdminArgs } | { kind: "error"; message: string };

/** Parses argv (without the node and script entries). Never throws. */
export function parseCreateAdminArgs(argv: readonly string[]): ParsedArgs {
  if (argv.some((arg) => arg === "--password" || arg.startsWith("--password="))) {
    return {
      kind: "error",
      message: "There is no --password flag, on purpose. Run without it to get a hidden prompt, or use --password-stdin.",
    };
  }

  let values: { email?: string; name?: string; "password-stdin"?: boolean; help?: boolean };
  try {
    ({ values } = parseArgs({
      args: [...argv],
      options: {
        email: { type: "string" },
        name: { type: "string" },
        "password-stdin": { type: "boolean" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch (error) {
    return { kind: "error", message: error instanceof Error ? error.message : String(error) };
  }

  if (values.help) return { kind: "help" };

  const email = values.email?.trim().toLowerCase() ?? "";
  if (!email) return { kind: "error", message: "--email is required." };
  if (!z.email().safeParse(email).success) return { kind: "error", message: `"${email}" is not a valid email address.` };

  const name = values.name?.trim() ?? "";
  if (!name) return { kind: "error", message: "--name is required." };
  if (name.length > 100) return { kind: "error", message: "--name must be at most 100 characters." };

  return { kind: "ok", args: { email, name, passwordStdin: values["password-stdin"] ?? false } };
}

/** Returns why the password is unacceptable, or null when it's fine. Lengths count characters, not UTF-16 units. */
export function adminPasswordProblem(password: string): string | null {
  const length = [...password].length;
  if (password.trim().length === 0) return "The password can't be empty or only spaces.";
  if (length < ADMIN_PASSWORD_MIN) return `Use at least ${ADMIN_PASSWORD_MIN} characters (that one has ${length}).`;
  if (length > ADMIN_PASSWORD_MAX) return `Use at most ${ADMIN_PASSWORD_MAX} characters.`;
  return null;
}
