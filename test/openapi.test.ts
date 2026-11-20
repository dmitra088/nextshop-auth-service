import type { AddressInfo } from "node:net";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { authOptions, createAuth, DISABLED_ADMIN_PATHS, DISABLED_OPENAPI_PATHS, type Auth } from "../src/auth.js";
import type { Mailer } from "../src/mail/index.js";
import { authOpenApiDocument } from "../src/openapi.js";
import { silentLogger, testEnv } from "./helpers.js";

// The real Better Auth configuration on the in-memory adapter, as in auth-flow.test.ts: the document the dev gateway's
// Swagger UI shows, and which of its paths the service answers over HTTP.

type Document = Awaited<ReturnType<typeof authOpenApiDocument>>;

describe("auth-service's OpenAPI document", () => {
  const mailer: Mailer = { transport: "console", send: () => Promise.resolve() };
  const database = memoryAdapter({ user: [], session: [], account: [], verification: [] });
  const servers: ReturnType<ReturnType<typeof createApp>["listen"]>[] = [];
  let auth: Auth;
  let document: Document;
  /** The app as index.ts builds it while API_DOCS_ENABLED is on. */
  let docsOn = "";
  /** And with it off, as in production by default. */
  let docsOff = "";

  const listen = async (app: ReturnType<typeof createApp>) => {
    const server = await new Promise<(typeof servers)[number]>((resolve) => {
      const started = app.listen(0, "127.0.0.1", () => resolve(started));
    });
    servers.push(server);
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  };

  beforeAll(async () => {
    auth = createAuth(authOptions({ env: testEnv(), database, mailer, logger: silentLogger() }));
    document = await authOpenApiDocument(auth, "0.1.0");
    const openApiDocument = () => authOpenApiDocument(auth, "0.1.0");
    docsOn = await listen(createApp({ auth, sha: "test", logger: silentLogger(), openApiDocument }));
    docsOff = await listen(createApp({ auth, sha: "test", logger: silentLogger() }));
  });

  afterAll(async () => {
    await Promise.all(servers.map((server) => new Promise<void>((resolve) => server.close(() => resolve()))));
  });

  it("names auth-service and sends Try it out to the relative /api/auth", () => {
    expect(document.openapi).toMatch(/^3\.1\./);
    expect(document.info).toEqual({
      title: "auth-service",
      version: "0.1.0",
      description: expect.stringContaining("better-auth.session_token") as string,
    });
    expect(document.servers).toEqual([{ url: "/api/auth" }]);
  });

  it("documents the endpoints the site signs in with, and the admin plugin's", () => {
    const methodsOf = (path: string) => Object.keys(document.paths[path] ?? {});
    expect(methodsOf("/sign-up/email")).toEqual(["post"]);
    expect(methodsOf("/sign-in/email")).toEqual(["post"]);
    expect(methodsOf("/sign-out")).toEqual(["post"]);
    expect(methodsOf("/get-session")).toEqual(["get", "post"]);
    expect(methodsOf("/request-password-reset")).toEqual(["post"]);
    expect(methodsOf("/reset-password")).toEqual(["post"]);
    expect(methodsOf("/admin/list-users")).toEqual(["get"]);
    expect(document.paths["/sign-in/email"]?.post?.requestBody?.content["application/json"].schema).toMatchObject({
      required: expect.arrayContaining(["email", "password"]) as string[],
    });
  });

  it("leaves out every path that is switched off over HTTP", () => {
    const paths = Object.keys(document.paths);
    for (const path of [...DISABLED_ADMIN_PATHS, ...DISABLED_OPENAPI_PATHS]) {
      expect(paths, path).not.toContain(path);
    }
  });

  it("declares no bearer or API-key auth: the browser's session cookie is what signs a call in", () => {
    expect(document).not.toHaveProperty("security");
    expect(Object.keys(document.components)).toEqual(["schemas"]);
    for (const [path, item] of Object.entries(document.paths)) {
      for (const [method, operation] of Object.entries(item)) {
        expect(operation, `${method} ${path}`).not.toHaveProperty("security");
      }
    }
    expect(JSON.stringify(document)).not.toMatch(/bearerAuth|apiKeyCookie/);
  });

  it("is served at /api/auth/openapi.json only when index.ts passes it", async () => {
    const response = await fetch(`${docsOn}/api/auth/openapi.json`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(await response.json()).toEqual(document);
    // Without it the path is Better Auth's, which has nothing there.
    expect((await fetch(`${docsOff}/api/auth/openapi.json`)).status).toBe(404);
  });

  it("never serves the openAPI plugin's own routes", async () => {
    for (const base of [docsOn, docsOff]) {
      for (const path of DISABLED_OPENAPI_PATHS) {
        const response = await fetch(`${base}/api/auth${path}`);
        expect(response.status, `${base === docsOn ? "docs on" : "docs off"}: ${path}`).toBe(404);
      }
    }
  });

  it("still builds the document in-process with the plugin's routes switched off", async () => {
    const raw = await auth.api.generateOpenAPISchema();
    expect(Object.keys(raw.paths)).toEqual(Object.keys(document.paths));
  });
});
