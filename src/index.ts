import { readFileSync } from "node:fs";
import { createLogger, createPool, loadEnv, onShutdown } from "@dmitra088/nextshop-service-kit";
import { createApp } from "./app.js";
import { authOptions, createAuth } from "./auth.js";
import { envSchema, googleConfigured } from "./config/env.js";
import { migrateOrExit } from "./db/migrate.js";
import { createMailer } from "./mail/index.js";
import { authOpenApiDocument } from "./openapi.js";

const env = loadEnv(envSchema);
const logger = createLogger("auth-service", { level: env.LOG_LEVEL });

process.on("unhandledRejection", (reason) => {
  logger.fatal({ err: reason }, "unhandled promise rejection");
  process.exit(1);
});
process.on("uncaughtException", (error) => {
  logger.fatal({ err: error }, "uncaught exception");
  process.exit(1);
});

// An empty allowlist fails env validation in production; locally it lets anyone register.
if (env.CUSTOMER_EMAIL_ALLOWLIST.length === 0) {
  logger.warn("CUSTOMER_EMAIL_ALLOWLIST is empty: anyone can create an account (development only)");
}
if (env.NODE_ENV === "production" && env.MAIL_TRANSPORT === "console") {
  logger.warn("MAIL_TRANSPORT=console in production: password reset links go to the log, not to customers");
}
if (new URL(env.PUBLIC_URL).port === String(env.PORT)) {
  logger.warn(
    { publicUrl: env.PUBLIC_URL },
    "PUBLIC_URL points at auth-service itself; it should be the gateway origin"
  );
}

const pool = createPool(env.DATABASE_URL, { logger, applicationName: "auth-service" });
const mailer = createMailer(env, logger);
const options = authOptions({ env, database: pool, mailer, logger });

await migrateOrExit({ options, pool, logger });

const auth = createAuth(options);
// src/index.ts under tsx and dist/index.js in the image both sit one level below package.json (the image's /app).
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
const app = createApp({
  auth,
  sha: env.GIT_SHA,
  logger,
  // GET /api/auth/openapi.json for the dev gateway's Swagger UI; off in production unless API_DOCS_ENABLED=true.
  ...(env.API_DOCS_ENABLED ? { openApiDocument: () => authOpenApiDocument(auth, version) } : {}),
});

const server = app.listen(env.PORT, (error) => {
  if (error) {
    logger.fatal({ err: error }, `could not listen on port ${env.PORT}`);
    process.exit(1);
  }
  logger.info(
    {
      port: env.PORT,
      publicUrl: env.PUBLIC_URL,
      google: googleConfigured(env),
      mail: env.MAIL_TRANSPORT,
      allowlist: env.CUSTOMER_EMAIL_ALLOWLIST.length,
      apiDocs: env.API_DOCS_ENABLED,
      sha: env.GIT_SHA,
    },
    "auth-service listening"
  );
});

// Outlive the gateway's idle upstream connections (Caddy keeps them 2 minutes), so it never reuses a socket that Node
// has just closed, which shows up as sporadic 502s.
server.keepAliveTimeout = 130_000;
server.headersTimeout = 131_000;

onShutdown(server, () => pool.end(), { logger });
