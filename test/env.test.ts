import { describe, expect, it } from "vitest";
import { DEFAULT_MAIL_FROM, envSchema, googleConfigured } from "../src/config/env.js";
import { rawEnv, TEST_SECRET } from "./helpers.js";

const issuesFor = (overrides: Record<string, string | undefined>) => {
  const result = envSchema.safeParse(rawEnv(overrides));
  return result.success ? [] : result.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
};

describe("auth-service env", () => {
  it("fills in defaults for local development", () => {
    const env = envSchema.parse(rawEnv());
    expect(env).toMatchObject({
      NODE_ENV: "development",
      PORT: 4000,
      PUBLIC_URL: "http://localhost:3000",
      BETTER_AUTH_SECRET: TEST_SECRET,
      CUSTOMER_EMAIL_ALLOWLIST: [],
      MAIL_TRANSPORT: "console",
      MAIL_FROM: DEFAULT_MAIL_FROM,
      LOG_LEVEL: "info",
      GIT_SHA: "dev",
    });
    expect(env.GOOGLE_CLIENT_ID).toBeUndefined();
    expect(env.MAIL_OUTBOX_FILE).toBeUndefined();
  });

  it("requires the core variables", () => {
    const result = envSchema.safeParse({});
    expect(result.success).toBe(false);
    const paths = result.success ? [] : result.error.issues.map((issue) => issue.path.join("."));
    expect(paths).toEqual(expect.arrayContaining(["PUBLIC_URL", "BETTER_AUTH_SECRET", "DATABASE_URL"]));
  });

  it("insists on a 32-character secret", () => {
    expect(issuesFor({ BETTER_AUTH_SECRET: "x".repeat(31) })).toEqual([expect.stringMatching(/^BETTER_AUTH_SECRET: /)]);
    expect(issuesFor({ BETTER_AUTH_SECRET: "x".repeat(32) })).toEqual([]);
  });

  it("normalises PUBLIC_URL to an origin and rejects paths and other schemes", () => {
    expect(envSchema.parse(rawEnv({ PUBLIC_URL: "https://d1234.cloudfront.net/" })).PUBLIC_URL).toBe(
      "https://d1234.cloudfront.net"
    );
    expect(issuesFor({ PUBLIC_URL: "https://d1234.cloudfront.net/shop" })).toHaveLength(1);
    expect(issuesFor({ PUBLIC_URL: "ftp://example.com" })).toHaveLength(1);
    expect(issuesFor({ PUBLIC_URL: "localhost:3000" })).toHaveLength(1);
  });

  it("wants a postgres URL", () => {
    expect(issuesFor({ DATABASE_URL: "mysql://u:p@db/auth" })).toEqual([expect.stringMatching(/^DATABASE_URL: /)]);
    expect(issuesFor({ DATABASE_URL: "postgresql://u:p@db:5432/auth" })).toEqual([]);
  });

  it("coerces PORT", () => {
    expect(envSchema.parse(rawEnv({ PORT: "4100" })).PORT).toBe(4100);
    expect(issuesFor({ PORT: "eighty" })).toHaveLength(1);
  });

  it("parses the allowlist and reports entries that aren't emails", () => {
    expect(
      envSchema.parse(rawEnv({ CUSTOMER_EMAIL_ALLOWLIST: " A@example.com,b@example.org " })).CUSTOMER_EMAIL_ALLOWLIST
    ).toEqual(["a@example.com", "b@example.org"]);
    expect(issuesFor({ CUSTOMER_EMAIL_ALLOWLIST: "a@example.com,bob@,carol" })).toEqual([
      "CUSTOMER_EMAIL_ALLOWLIST: not an email address: bob@, carol",
    ]);
  });

  it("treats empty Google values as unset and needs both halves", () => {
    const off = envSchema.parse(rawEnv({ GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "  " }));
    expect(googleConfigured(off)).toBe(false);
    const on = envSchema.parse(
      rawEnv({ GOOGLE_CLIENT_ID: "id.apps.googleusercontent.com", GOOGLE_CLIENT_SECRET: "s3cret" })
    );
    expect(googleConfigured(on)).toBe(true);
    expect(issuesFor({ GOOGLE_CLIENT_ID: "id.apps.googleusercontent.com" })).toEqual([
      expect.stringMatching(/^GOOGLE_CLIENT_SECRET: set both/),
    ]);
    expect(issuesFor({ GOOGLE_CLIENT_SECRET: "s3cret" })).toEqual([
      expect.stringMatching(/^GOOGLE_CLIENT_ID: set both/),
    ]);
  });

  it("needs a region and a sender for SES", () => {
    expect(issuesFor({ MAIL_TRANSPORT: "ses" })).toEqual([
      "AWS_REGION: is required when MAIL_TRANSPORT=ses",
      expect.stringMatching(/^MAIL_FROM: is required when MAIL_TRANSPORT=ses/),
    ]);
    expect(
      issuesFor({ MAIL_TRANSPORT: "ses", AWS_REGION: "ap-south-1", MAIL_FROM: "NextShop <shop@example.com>" })
    ).toEqual([]);
    expect(issuesFor({ MAIL_TRANSPORT: "smtp" })).toHaveLength(1);
  });

  it("requires the allowlist in production only", () => {
    expect(issuesFor({ NODE_ENV: "production" })).toEqual([
      expect.stringMatching(/^CUSTOMER_EMAIL_ALLOWLIST: is required in production/),
    ]);
    expect(issuesFor({ NODE_ENV: "production", CUSTOMER_EMAIL_ALLOWLIST: " , " })).toHaveLength(1);
    expect(issuesFor({ NODE_ENV: "production", CUSTOMER_EMAIL_ALLOWLIST: "a@example.com" })).toEqual([]);
    expect(issuesFor({ CUSTOMER_EMAIL_ALLOWLIST: "" })).toEqual([]);
  });

  it("refuses the dev outbox in production", () => {
    expect(
      issuesFor({
        NODE_ENV: "production",
        CUSTOMER_EMAIL_ALLOWLIST: "a@example.com",
        MAIL_OUTBOX_FILE: ".mail/outbox.jsonl",
      })
    ).toEqual([expect.stringMatching(/^MAIL_OUTBOX_FILE: is for local development only/)]);
    expect(issuesFor({ MAIL_OUTBOX_FILE: ".mail/outbox.jsonl" })).toEqual([]);
  });

  it("serves the API docs outside production and not in production, unless API_DOCS_ENABLED says otherwise", () => {
    const production = { NODE_ENV: "production", CUSTOMER_EMAIL_ALLOWLIST: "a@example.com" };
    expect(envSchema.parse(rawEnv()).API_DOCS_ENABLED).toBe(true);
    expect(envSchema.parse(rawEnv({ NODE_ENV: "test" })).API_DOCS_ENABLED).toBe(true);
    expect(envSchema.parse(rawEnv(production)).API_DOCS_ENABLED).toBe(false);
    // An empty value in an env file keeps the default.
    expect(envSchema.parse(rawEnv({ ...production, API_DOCS_ENABLED: " " })).API_DOCS_ENABLED).toBe(false);
    expect(envSchema.parse(rawEnv({ API_DOCS_ENABLED: "" })).API_DOCS_ENABLED).toBe(true);
    expect(envSchema.parse(rawEnv({ ...production, API_DOCS_ENABLED: "true" })).API_DOCS_ENABLED).toBe(true);
    expect(envSchema.parse(rawEnv({ API_DOCS_ENABLED: "false" })).API_DOCS_ENABLED).toBe(false);
    for (const value of ["TRUE", "1", "yes", "on"]) {
      expect(issuesFor({ API_DOCS_ENABLED: value }), value).toHaveLength(1);
    }
  });

  it("only accepts pino log levels", () => {
    expect(issuesFor({ LOG_LEVEL: "verbose" })).toHaveLength(1);
    expect(envSchema.parse(rawEnv({ LOG_LEVEL: "debug" })).LOG_LEVEL).toBe("debug");
  });
});
