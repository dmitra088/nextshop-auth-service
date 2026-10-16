import { createLogger } from "@dmitra088/nextshop-service-kit";
import { envSchema, type Env } from "../src/config/env.js";

export const TEST_SECRET = "test-secret-test-secret-test-secret-0123456789";

/** The minimum valid environment, plus overrides. Values are strings, as they would be in process.env. */
export const rawEnv = (overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> => ({
  PUBLIC_URL: "http://localhost:3000",
  BETTER_AUTH_SECRET: TEST_SECRET,
  DATABASE_URL: "postgres://auth_user:test@127.0.0.1:55499/auth_db",
  ...overrides,
});

export const testEnv = (overrides: Record<string, string | undefined> = {}): Env => envSchema.parse(rawEnv(overrides));

export const silentLogger = () => createLogger("auth-service-test", { level: "silent" });
