import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createApp, redactAuthPath } from "../src/app.js";
import { silentLogger } from "./helpers.js";

describe("auth-service app", () => {
  const handler = vi.fn(async (request: Request) => {
    const body = request.method === "POST" ? await request.text() : "";
    return Response.json({ path: new URL(request.url).pathname, method: request.method, body });
  });
  const app = createApp({ auth: { handler }, sha: "abc1234", logger: silentLogger() });
  let server: ReturnType<typeof app.listen>;
  let base = "";

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, "127.0.0.1", () => resolve());
    });
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("serves /healthz with the git SHA and no-store", async () => {
    const response = await fetch(`${base}/healthz`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-powered-by")).toBeNull();
    expect(await response.json()).toEqual({ ok: true, service: "auth-service", sha: "abc1234" });
  });

  it("hands /api/auth/* to Better Auth with the raw body intact", async () => {
    const payload = JSON.stringify({ email: "priya@example.com", password: "correct horse" });
    const response = await fetch(`${base}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: payload,
    });
    expect(await response.json()).toEqual({ path: "/api/auth/sign-in/email", method: "POST", body: payload });
  });

  it("refuses oversized auth requests before Better Auth reads them", async () => {
    handler.mockClear();
    const response = await fetch(`${base}/api/auth/sign-up/email`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "x".repeat(70_000) }),
    });
    expect(response.status).toBe(413);
    expect(await response.json()).toEqual({ error: { code: "payload_too_large", message: expect.any(String) as string } });
    expect(handler).not.toHaveBeenCalled();
  });

  it("answers unknown paths with a JSON 404", async () => {
    const response = await fetch(`${base}/nope`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { code: "not_found", message: "Not found." } });
  });
});

describe("redactAuthPath", () => {
  it("hides reset tokens and leaves other paths alone", () => {
    expect(redactAuthPath("/api/auth/reset-password/abcDEF123")).toBe("/api/auth/reset-password/[redacted]");
    expect(redactAuthPath("/api/auth/reset-password")).toBe("/api/auth/reset-password");
    expect(redactAuthPath("/api/auth/get-session")).toBe("/api/auth/get-session");
  });
});
