import { ADMIN_ROLES, type Logger } from "@dmitra088/nextshop-service-kit";
import { betterAuth, type BetterAuthOptions, type DBAdapterInstance } from "better-auth";
import { admin } from "better-auth/plugins/admin";
import { openAPI } from "better-auth/plugins/open-api";
import type { Pool } from "pg";
import { inviteDecision, maskEmail } from "./allowlist.js";
import type { Env } from "./config/env.js";
import { resetPasswordEmail, type Mailer } from "./mail/index.js";

/**
 * Admin-plugin endpoints that are switched off over HTTP, so nobody can mint an admin (or act as another user) through
 * the API, not even an admin. Admins are created only by `create-admin`, which calls `auth.api.createUser` in-process.
 * `/admin/update-user` is here too because its `data.role` can grant admin just like set-role. set-user-password and
 * remove-user are off as well: the admin zone only lists customers, and a stolen admin session shouldn't be able to take
 * over or delete their accounts.
 */
export const DISABLED_ADMIN_PATHS = [
  "/admin/create-user",
  "/admin/set-role",
  "/admin/update-user",
  "/admin/impersonate-user",
  "/admin/stop-impersonating",
  "/admin/set-user-password",
  "/admin/remove-user",
];

/**
 * The openAPI plugin's own routes, switched off over HTTP in every environment. Its raw document claims bearer-token
 * auth, which this service doesn't accept, and `/reference` loads an unpinned script from a CDN. The plugin is there
 * for `auth.api.generateOpenAPISchema()`, in-process, which src/openapi.ts turns into GET /api/auth/openapi.json
 * (dev only).
 */
export const DISABLED_OPENAPI_PATHS = ["/open-api/generate-schema", "/reference"];

const HOUR = 60 * 60;
const DAY = 24 * HOUR;

type BetterAuthLogLevel = "debug" | "info" | "warn" | "error";

const BETTER_AUTH_LEVEL: Record<Env["LOG_LEVEL"], BetterAuthLogLevel> = {
  fatal: "error",
  error: "error",
  warn: "warn",
  info: "info",
  debug: "debug",
  trace: "debug",
  silent: "error",
};

export type AuthDeps = {
  env: Env;
  /** A pg Pool in production (Better Auth's built-in Kysely adapter); tests pass the in-memory adapter. */
  database: Pool | DBAdapterInstance;
  mailer: Mailer;
  logger: Logger;
};

/** Better Auth's configuration. Kept separate from `createAuth` so migrations can run before the instance exists. */
export function authOptions({ env, database, mailer, logger }: AuthDeps) {
  const allowlist = new Set(env.CUSTOMER_EMAIL_ALLOWLIST);
  const betterAuthLogger = logger.child({ component: "better-auth" });
  const google =
    env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
      ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
      : undefined;

  return {
    appName: "NextShop",
    // The gateway origin, never auth-service's own :4000: links, redirects and cookies must point at the public site.
    baseURL: env.PUBLIC_URL,
    basePath: "/api/auth",
    secret: env.BETTER_AUTH_SECRET,
    database,
    trustedOrigins: [env.PUBLIC_URL],

    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      resetPasswordTokenExpiresIn: HOUR,
      // A reset is often a response to a compromised password: sign out every other device too.
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: ({ user, url }) => {
        const message = resetPasswordEmail({ to: user.email, name: user.name, url });
        // Not awaited: a slow or failing mail provider must not change this endpoint's status or timing, which would
        // reveal whether the address has an account. Failures are logged instead.
        mailer.send(message).catch((error: unknown) => {
          logger.error({ err: error, mail: { kind: message.kind, to: maskEmail(user.email) } }, "could not send email");
        });
        return Promise.resolve();
      },
    },

    socialProviders: google ? { google: { ...google, prompt: "select_account" as const } } : {},

    account: {
      // A Google sign-in must never attach itself to an existing password (or admin) account.
      accountLinking: { enabled: false },
      encryptOAuthTokens: true,
    },

    session: { expiresIn: 7 * DAY, updateAge: DAY },

    user: {
      validateUserInfo: ({ user, source }) => {
        const rejection = inviteDecision({ email: user.email, source }, allowlist);
        if (rejection) {
          logger.warn(
            { action: source.action, method: source.method, email: maskEmail(user.email) },
            "refused: email is not on CUSTOMER_EMAIL_ALLOWLIST"
          );
        }
        return rejection;
      },
    },

    // openAPI adds no tables, hooks or fields: only its two routes, which disabledPaths turns off.
    plugins: [admin({ adminRoles: [...ADMIN_ROLES], defaultRole: "user" }), openAPI({ disableDefaultReference: true })],
    disabledPaths: [...DISABLED_ADMIN_PATHS, ...DISABLED_OPENAPI_PATHS],

    // Better Auth's defaults stay (on in production; 3 tries per 10 s on /sign-in and /sign-up). get-session is read on
    // every page render by several zones, so it gets more headroom.
    rateLimit: { customRules: { "/get-session": { window: 10, max: 300 } } },

    onAPIError: { errorURL: `${env.PUBLIC_URL}/login` },

    advanced: {
      // Better Auth switches its Origin/CSRF and callback-URL checks off whenever NODE_ENV=test or TEST is set. Pin them
      // on, so a stray variable in some environment can't silently disable CSRF protection.
      disableOriginCheck: false,
      disableCSRFCheck: false,
    },

    logger: {
      disabled: env.LOG_LEVEL === "silent",
      level: BETTER_AUTH_LEVEL[env.LOG_LEVEL],
      log: (level: BetterAuthLogLevel, message: string, ...args: unknown[]) => {
        const err = args.find((arg) => arg instanceof Error);
        const rest = args.filter((arg) => !(arg instanceof Error));
        betterAuthLogger[level]({ ...(err ? { err } : {}), ...(rest.length > 0 ? { args: rest } : {}) }, message);
      },
    },

    telemetry: { enabled: false },
  } satisfies BetterAuthOptions;
}

export type AuthOptions = ReturnType<typeof authOptions>;

export const createAuth = (options: AuthOptions) => betterAuth(options);

export type Auth = ReturnType<typeof createAuth>;
