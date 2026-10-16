// Creates an admin account. Compiled to dist/scripts/create-admin.js and shipped in the image.
//
//   local:  npm run admin:create -- --email you@example.com --name "Your Name"     (in services/auth-service)
//   prod:   docker compose exec -it auth-service node dist/scripts/create-admin.js --email ... --name ...
//
// See USAGE in create-admin-args.ts for options and exit codes.

import { createInterface } from "node:readline";
import { createLogger, createPool, loadEnv } from "@dmitra088/nextshop-service-kit";
import { isAPIError } from "better-auth/api";
import { authOptions, createAuth } from "../auth.js";
import { envSchema } from "../config/env.js";
import { migrate } from "../db/migrate.js";
import { createMailer } from "../mail/index.js";
import { ADMIN_PASSWORD_MIN, USAGE, adminPasswordProblem, parseCreateAdminArgs } from "./create-admin-args.js";

const EXIT = { created: 0, failed: 1, badInput: 2, exists: 3, cancelled: 130 } as const;

class ExitError extends Error {
  constructor(
    message: string,
    readonly code: number
  ) {
    super(message);
  }
}

const say = (message: string) => process.stdout.write(`${message}\n`);
const complain = (message: string) => process.stderr.write(`${message}\n`);

/** Reads one line without echoing it. Handles backspace, paste, Ctrl+C and stray escape sequences (arrow keys). */
function promptHidden(question: string): Promise<string> {
  const { stdin, stdout } = process;
  return new Promise((resolve, reject) => {
    let value = "";
    let inEscape = false;

    const finish = (error?: Error) => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };

    const onData = (chunk: string) => {
      for (const char of chunk) {
        if (inEscape) {
          if (/[A-Za-z~]/.test(char)) inEscape = false;
          continue;
        }
        switch (char) {
          case "\u001b":
            inEscape = true;
            break;
          case "\r":
          case "\n":
          case "\u0004":
            finish();
            return;
          case "\u0003":
            finish(new ExitError("Cancelled.", EXIT.cancelled));
            return;
          case "\u007f":
          case "\b":
            value = [...value].slice(0, -1).join("");
            break;
          default:
            if (char >= " ") value += char;
        }
      }
    };

    stdout.write(question);
    stdin.setRawMode(true);
    stdin.setEncoding("utf8");
    stdin.on("data", onData);
    stdin.resume();
  });
}

async function askPasswordTwice(): Promise<string> {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    const password = await promptHidden(`Password (at least ${ADMIN_PASSWORD_MIN} characters): `);
    const problem = adminPasswordProblem(password);
    if (problem) {
      complain(problem);
      continue;
    }
    if ((await promptHidden("Type it again: ")) !== password) {
      complain("The two passwords don't match.");
      continue;
    }
    return password;
  }
  throw new ExitError("No acceptable password after 3 tries.", EXIT.badInput);
}

/** The first line of piped stdin, without its line ending. */
async function readPasswordFromStdin(): Promise<string> {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });
  try {
    for await (const line of lines) return line.replace(/\r$/, "");
    return "";
  } finally {
    lines.close();
  }
}

async function getPassword(passwordStdin: boolean): Promise<string> {
  if (passwordStdin) {
    if (process.stdin.isTTY) {
      throw new ExitError("--password-stdin expects the password piped in. Drop the flag to get a hidden prompt.", EXIT.badInput);
    }
    const password = await readPasswordFromStdin();
    const problem = adminPasswordProblem(password);
    if (problem) throw new ExitError(problem, EXIT.badInput);
    return password;
  }
  if (!process.stdin.isTTY) {
    throw new ExitError(
      [
        "There's no interactive terminal for the hidden password prompt.",
        "  - Production: use `docker compose exec -it ...` (note -it).",
        "  - Git Bash (mintty): prefix the command with `winpty`, or use PowerShell.",
        "  - Scripts: pipe the password and pass --password-stdin.",
      ].join("\n"),
      EXIT.badInput
    );
  }
  return askPasswordTwice();
}

async function main(): Promise<number> {
  const parsed = parseCreateAdminArgs(process.argv.slice(2));
  if (parsed.kind === "help") {
    say(USAGE);
    return EXIT.created;
  }
  if (parsed.kind === "error") {
    complain(`${parsed.message}\n\n${USAGE}`);
    return EXIT.badInput;
  }
  const { email, name, passwordStdin } = parsed.args;
  const password = await getPassword(passwordStdin);

  const env = loadEnv(envSchema);
  // Keep the terminal readable: Better Auth's and the migration's info lines only show with LOG_LEVEL=debug.
  const logger = createLogger("auth-service:create-admin", { level: env.LOG_LEVEL === "info" ? "warn" : env.LOG_LEVEL });
  const pool = createPool(env.DATABASE_URL, { max: 3, logger, applicationName: "auth-service:create-admin" });

  try {
    const options = authOptions({ env, database: pool, mailer: createMailer(env, logger), logger });
    say("Checking the auth database schema...");
    await migrate({ options, pool, logger });

    const auth = createAuth(options);
    // Called in-process with no headers, so the admin plugin skips its session check. (The HTTP route
    // /api/auth/admin/create-user is disabled; disabledPaths only applies to HTTP requests.)
    const { user } = await auth.api.createUser({ body: { email, password, name, role: "admin" } });
    say(`Created admin ${user.email} (id ${user.id}).`);
    say(`Sign in at ${env.PUBLIC_URL}/admin/login`);
    return EXIT.created;
  } catch (error) {
    if (isAPIError(error)) {
      const code = (error.body as { code?: string } | undefined)?.code;
      if (code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" || code === "USER_ALREADY_EXISTS") {
        complain(`An account with ${email} already exists. Nothing was changed.`);
        return EXIT.exists;
      }
      complain(`Could not create the admin: ${error.message}`);
      return EXIT.failed;
    }
    complain(`Could not create the admin: ${error instanceof Error ? error.message : String(error)}`);
    return EXIT.failed;
  } finally {
    await pool.end();
  }
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    if (error instanceof ExitError) {
      complain(error.message);
      process.exit(error.code);
    }
    complain(`Could not create the admin: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(EXIT.failed);
  }
);
