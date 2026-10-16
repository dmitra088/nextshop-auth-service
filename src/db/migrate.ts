import { setTimeout as sleep } from "node:timers/promises";
import type { Logger } from "@dmitra088/nextshop-service-kit";
import type { BetterAuthOptions } from "better-auth";
import { getMigrations } from "better-auth/db/migration";
import type { Pool, PoolClient } from "pg";

/** Every auth-service instance (and create-admin) takes this lock, so two never migrate at once. */
const LOCK_NAME = "nextshop:auth-service:migrations";

export type MigrateDeps = {
  options: BetterAuthOptions;
  pool: Pool;
  logger: Logger;
  /** How long to wait for Postgres to accept connections. Default 30 s (compose may still be starting it). */
  connectTimeoutMs?: number;
  /** How long to wait for another instance's migration lock. Default 60 s. */
  lockTimeoutMs?: number;
};

const TRANSIENT_CODES = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "ENOTFOUND",
  "EAI_AGAIN",
  "ETIMEDOUT",
  "57P03", // cannot_connect_now: the server is starting up
  "08001",
  "08006",
]);

function isTransient(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code === "string" && TRANSIENT_CODES.has(code)) return true;
  // AggregateError (IPv4 + IPv6 both refused) carries the codes on its members.
  if (error instanceof AggregateError) return error.errors.some(isTransient);
  return /timeout exceeded when trying to connect|Connection terminated/i.test(error.message);
}

/** Retries `SELECT 1` while Postgres is still coming up. Wrong credentials or a missing database fail at once. */
export async function waitForDatabase(pool: Pool, logger: Logger, timeoutMs = 30_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let announced = false;
  for (;;) {
    try {
      await pool.query("SELECT 1");
      return;
    } catch (error) {
      if (!isTransient(error) || Date.now() >= deadline) throw error;
      if (!announced) {
        logger.info({ err: error }, "waiting for the database to accept connections");
        announced = true;
      }
      await sleep(1000);
    }
  }
}

async function acquireLock(client: PoolClient, timeoutMs: number, logger: Logger): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let announced = false;
  for (;;) {
    const { rows } = await client.query<{ locked: boolean }>(
      "SELECT pg_try_advisory_lock(hashtextextended($1, 0)) AS locked",
      [LOCK_NAME]
    );
    if (rows[0]?.locked) return;
    if (Date.now() >= deadline) throw new Error(`gave up after ${timeoutMs} ms waiting for the migration lock`);
    if (!announced) {
      logger.info("another instance is migrating the auth schema; waiting");
      announced = true;
    }
    await sleep(500);
  }
}

/**
 * Brings Better Auth's tables (user, session, account, verification, plus the admin plugin's columns) up to date:
 * wait for Postgres, take the advisory lock, log the plan, run it, release. Throws on failure.
 */
export async function migrate({
  options,
  pool,
  logger,
  connectTimeoutMs = 30_000,
  lockTimeoutMs = 60_000,
}: MigrateDeps): Promise<void> {
  await waitForDatabase(pool, logger, connectTimeoutMs);

  const client = await pool.connect();
  let locked = false;
  try {
    await acquireLock(client, lockTimeoutMs, logger);
    locked = true;

    const plan = await getMigrations(options);
    for (const problem of plan.schemaProblems) logger.warn({ problem }, "auth schema problem");

    const pending = plan.toBeCreated.length + plan.toBeAdded.length + plan.toBeAddedIndexes.length;
    if (pending === 0) {
      logger.info("auth schema is up to date");
      return;
    }
    for (const { table, fields } of plan.toBeCreated) {
      logger.info({ table, columns: Object.keys(fields) }, `migration: create table "${table}"`);
    }
    for (const { table, fields } of plan.toBeAdded) {
      logger.info({ table, columns: Object.keys(fields) }, `migration: add columns to "${table}"`);
    }
    for (const { table, name } of plan.toBeAddedIndexes) {
      logger.info({ table, index: name }, `migration: create index "${name}"`);
    }
    await plan.runMigrations();
    logger.info({ changes: pending }, "auth schema migrated");
  } finally {
    if (locked) {
      await client
        .query("SELECT pg_advisory_unlock(hashtextextended($1, 0))", [LOCK_NAME])
        .catch((error: unknown) => logger.warn({ err: error }, "could not release the migration lock"));
    }
    // Close this connection rather than pooling it: a session-level lock dies with its session, whatever happened.
    client.release(true);
  }
}

/** For startup: migrate, or log the reason and exit 1 so the container restarts instead of serving a broken schema. */
export async function migrateOrExit(deps: MigrateDeps): Promise<void> {
  try {
    await migrate(deps);
  } catch (error) {
    deps.logger.fatal({ err: error }, "auth schema migration failed");
    process.exit(1);
  }
}
