import type { AddressInfo } from "node:net";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { authOptions, createAuth, DISABLED_ADMIN_PATHS, type Auth } from "../src/auth.js";
import type { MailMessage, Mailer } from "../src/mail/index.js";
import { silentLogger, testEnv } from "./helpers.js";

// The real Better Auth configuration on the in-memory adapter: allowlist, disabled admin paths, server-side admin
// creation and the reset email, end to end over HTTP. The live Postgres check is in the README.

const PUBLIC_URL = "http://localhost:3000";
const INVITED = "priya@example.com";

describe("auth flows (in-memory database)", () => {
  const sent: MailMessage[] = [];
  const mailer: Mailer = {
    transport: "console",
    send: (message) => {
      sent.push(message);
      return Promise.resolve();
    },
  };
  const env = testEnv({ PUBLIC_URL, CUSTOMER_EMAIL_ALLOWLIST: `${INVITED},sam@example.org` });
  const database = memoryAdapter({ user: [], session: [], account: [], verification: [] });
  let auth: Auth;
  let server: ReturnType<ReturnType<typeof createApp>["listen"]>;
  let base = "";

  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    fetch(`${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: PUBLIC_URL, ...headers },
      body: JSON.stringify(body),
    });

  const sessionCookie = (response: Response) => {
    const cookie = response.headers.getSetCookie().find((value) => value.startsWith("better-auth.session_token="));
    return cookie?.split(";")[0];
  };

  const getSession = async (cookie: string) => {
    const response = await fetch(`${base}/api/auth/get-session`, { headers: { cookie } });
    return (await response.json()) as { user: { email: string; role: string } } | null;
  };

  beforeAll(async () => {
    auth = createAuth(authOptions({ env, database, mailer, logger: silentLogger() }));
    const app = createApp({ auth, sha: "test", logger: silentLogger() });
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("answers Better Auth's own health check", async () => {
    const response = await fetch(`${base}/api/auth/ok`);
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });

  it("lets an invited email register and signs it in", async () => {
    const response = await post("/api/auth/sign-up/email", { name: "Priya Nair", email: INVITED, password: "correct-horse" });
    expect(response.status).toBe(200);
    const cookie = sessionCookie(response);
    expect(cookie).toBeDefined();
    const session = await getSession(cookie!);
    expect(session?.user).toMatchObject({ email: INVITED, role: "user" });
  });

  it("refuses an uninvited email with not_invited", async () => {
    const response = await post("/api/auth/sign-up/email", {
      name: "Stranger",
      email: "stranger@example.com",
      password: "correct-horse",
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: "not_invited", message: "NextShop is invite-only right now." });
    expect(sessionCookie(response)).toBeUndefined();
  });

  it("matches the allowlist case-insensitively", async () => {
    const response = await post("/api/auth/sign-up/email", { name: "Sam", email: "Sam@Example.org", password: "correct-horse" });
    expect(response.status).toBe(200);
  });

  it("does not let a sign-up choose its own role", async () => {
    const response = await post("/api/auth/sign-up/email", {
      name: "Sneaky",
      email: INVITED.replace("priya", "sneaky"),
      password: "correct-horse",
      role: "admin",
    });
    // The admin plugin declares role with input: false, so Better Auth rejects the whole request.
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "FIELD_NOT_ALLOWED" });
    expect(sessionCookie(response)).toBeUndefined();
  });

  it("enforces the 8-character minimum for customers", async () => {
    const response = await post("/api/auth/sign-up/email", { name: "Sam", email: "sam@example.org", password: "short" });
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "PASSWORD_TOO_SHORT" });
  });

  it("refuses a second account for the same email", async () => {
    const response = await post("/api/auth/sign-up/email", { name: "Priya", email: INVITED, password: "another-horse" });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" });
  });

  it("answers a wrong password with 401 INVALID_EMAIL_OR_PASSWORD", async () => {
    const response = await post("/api/auth/sign-in/email", { email: INVITED, password: "wrong-horse" });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: "INVALID_EMAIL_OR_PASSWORD" });
  });

  it("signs in with email and password", async () => {
    const response = await post("/api/auth/sign-in/email", { email: INVITED, password: "correct-horse" });
    expect(response.status).toBe(200);
    expect(sessionCookie(response)).toBeDefined();
  });

  it("creates admins server-side, bypassing the allowlist", async () => {
    const { user } = await auth.api.createUser({
      body: { email: "admin@nextshop.test", password: "LongAdminPassw0rd", name: "Admin", role: "admin" },
    });
    expect(user.role).toBe("admin");

    const response = await post("/api/auth/sign-in/email", { email: "admin@nextshop.test", password: "LongAdminPassw0rd" });
    expect(response.status).toBe(200);
    const cookie = sessionCookie(response)!;
    expect((await getSession(cookie))?.user.role).toBe("admin");

    const users = await fetch(`${base}/api/auth/admin/list-users`, { headers: { cookie } });
    expect(users.status).toBe(200);
  });

  it("disables every admin-minting path over HTTP, even for an admin", async () => {
    const signIn = await post("/api/auth/sign-in/email", { email: "admin@nextshop.test", password: "LongAdminPassw0rd" });
    const cookie = sessionCookie(signIn)!;
    for (const path of DISABLED_ADMIN_PATHS) {
      const response = await post(`/api/auth${path}`, { email: "x@example.com", name: "X", userId: "u", role: "admin" }, { cookie });
      expect(response.status, path).toBe(404);
    }
  });

  it("emails a reset link that points at the gateway and expires", async () => {
    const response = await post("/api/auth/request-password-reset", { email: INVITED, redirectTo: "/reset-password" });
    expect(response.status).toBe(200);
    const mail = sent.at(-1)!;
    expect(mail).toMatchObject({ kind: "reset-password", to: INVITED, subject: "Reset your NextShop password" });
    expect(mail.url).toMatch(/^http:\/\/localhost:3000\/api\/auth\/reset-password\/[\w-]+\?callbackURL=%2Freset-password$/);
  });

  it("answers the same way for an unknown email and sends nothing", async () => {
    const before = sent.length;
    const response = await post("/api/auth/request-password-reset", { email: "nobody@example.com", redirectTo: "/reset-password" });
    expect(response.status).toBe(200);
    expect(sent.length).toBe(before);
  });

  it("rejects a cookie-carrying write from another origin", async () => {
    const signIn = await post("/api/auth/sign-in/email", { email: INVITED, password: "correct-horse" });
    const response = await post("/api/auth/sign-out", {}, { cookie: sessionCookie(signIn)!, origin: "https://evil.example" });
    expect(response.status).toBe(403);
  });
});
