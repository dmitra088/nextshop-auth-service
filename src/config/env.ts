import * as z from "zod";
import { parseAllowlist } from "../allowlist.js";

/** `.env` files and compose turn `KEY=` into an empty string; treat that as "not set". */
const optionalString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().trim().optional()
);

export const DEFAULT_MAIL_FROM = "NextShop <no-reply@nextshop.local>";

/** An http(s) origin such as `https://d1234.cloudfront.net`; a trailing slash is fine, a path is not. */
const publicUrl = z.string().transform((value, ctx) => {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    ctx.addIssue({ code: "custom", message: "must be a URL such as http://localhost:3000" });
    return z.NEVER;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    ctx.addIssue({ code: "custom", message: "must use http or https" });
    return z.NEVER;
  }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "" || url.username !== "" || url.password !== "") {
    ctx.addIssue({ code: "custom", message: "must be an origin with no path, such as https://d1234.cloudfront.net" });
    return z.NEVER;
  }
  return url.origin;
});

const allowlist = z
  .string()
  .default("")
  .transform((value, ctx) => {
    const emails = parseAllowlist(value);
    const invalid = emails.filter((email) => !z.email().safeParse(email).success);
    if (invalid.length > 0) {
      ctx.addIssue({ code: "custom", message: `not an email address: ${invalid.join(", ")}` });
      return z.NEVER;
    }
    return emails;
  });

export const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().min(1).max(65_535).default(4000),
    /** The gateway origin. Better Auth's baseURL: every link, redirect and cookie is built from it. */
    PUBLIC_URL: publicUrl,
    BETTER_AUTH_SECRET: z
      .string()
      .min(32, "must be at least 32 characters (generate it once; never rotate it on deploy)"),
    DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must be a postgres:// connection URL"),
    GOOGLE_CLIENT_ID: optionalString,
    GOOGLE_CLIENT_SECRET: optionalString,
    CUSTOMER_EMAIL_ALLOWLIST: allowlist,
    MAIL_TRANSPORT: z.enum(["console", "ses"]).default("console"),
    MAIL_FROM: optionalString,
    /** Dev only: the console transport also appends each email as one JSON line here. */
    MAIL_OUTBOX_FILE: optionalString,
    AWS_REGION: optionalString,
    /**
     * Serve GET /api/auth/openapi.json, for the dev gateway's Swagger UI (http://localhost:3000/api/docs). "true" or
     * "false"; unset or empty, it is on outside production and off in production.
     */
    API_DOCS_ENABLED: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
      z.enum(["true", "false"]).optional()
    ),
    LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
    GIT_SHA: z.string().trim().min(1).default("dev"),
  })
  .superRefine((env, ctx) => {
    if (Boolean(env.GOOGLE_CLIENT_ID) !== Boolean(env.GOOGLE_CLIENT_SECRET)) {
      ctx.addIssue({
        code: "custom",
        path: [env.GOOGLE_CLIENT_ID ? "GOOGLE_CLIENT_SECRET" : "GOOGLE_CLIENT_ID"],
        message: "set both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET, or neither (Google sign-in is then off)",
      });
    }
    if (env.MAIL_TRANSPORT === "ses") {
      if (!env.AWS_REGION) {
        ctx.addIssue({ code: "custom", path: ["AWS_REGION"], message: "is required when MAIL_TRANSPORT=ses" });
      }
      if (!env.MAIL_FROM) {
        ctx.addIssue({
          code: "custom",
          path: ["MAIL_FROM"],
          message: "is required when MAIL_TRANSPORT=ses (a sender identity verified in SES)",
        });
      }
    }
    if (env.NODE_ENV === "production" && env.CUSTOMER_EMAIL_ALLOWLIST.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["CUSTOMER_EMAIL_ALLOWLIST"],
        message: "is required in production (sign-up is invite-only): list the customers' emails, comma-separated",
      });
    }
    if (env.NODE_ENV === "production" && env.MAIL_OUTBOX_FILE) {
      ctx.addIssue({
        code: "custom",
        path: ["MAIL_OUTBOX_FILE"],
        message: "is for local development only; it would write reset links to disk",
      });
    }
  })
  .transform((env) => ({
    ...env,
    MAIL_FROM: env.MAIL_FROM ?? DEFAULT_MAIL_FROM,
    API_DOCS_ENABLED:
      env.API_DOCS_ENABLED === undefined ? env.NODE_ENV !== "production" : env.API_DOCS_ENABLED === "true",
  }));

export type Env = z.output<typeof envSchema>;

/** Google sign-in is on only when both halves of the OAuth client are configured. */
export const googleConfigured = (env: Pick<Env, "GOOGLE_CLIENT_ID" | "GOOGLE_CLIENT_SECRET">) =>
  Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
