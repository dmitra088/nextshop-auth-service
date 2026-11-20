import type { AddressInfo } from "node:net";
import { memoryAdapter } from "better-auth/adapters/memory";
import type { Path } from "better-auth/plugins/open-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { authOptions, createAuth, DISABLED_ADMIN_PATHS, DISABLED_OPENAPI_PATHS, type Auth } from "../src/auth.js";
import type { Mailer } from "../src/mail/index.js";
import { authOpenApiDocument, URL_FIELD_EXAMPLES } from "../src/openapi.js";
import { silentLogger, testEnv } from "./helpers.js";

// The real Better Auth configuration on the in-memory adapter, as in auth-flow.test.ts: the document the dev gateway's
// Swagger UI shows, and which of its paths the service answers over HTTP.

type Document = Awaited<ReturnType<typeof authOpenApiDocument>>;

type PropertySchema = { type?: unknown; examples?: unknown[]; example?: unknown; default?: unknown };

/** A path item's operations, typed: Object.entries() alone gives `any` for an interface such as Path. */
const operationsOf = (item: Path) => Object.entries(item) as [string, NonNullable<Path["get"]> | undefined][];

/** One operation's JSON request-body properties, as the served document gives them. */
const bodyProperties = (document: Document, path: string): Record<string, PropertySchema> =>
  document.paths[path]?.post?.requestBody?.content["application/json"].schema.properties ?? {};

/**
 * The body Swagger UI 5 pre-fills in Try it out, near enough for these endpoints: every property, from its first
 * example, else its example or default, else a placeholder by type ("string", true, 0, [], {}). Then the fields a
 * reader types in replace theirs.
 */
function prefilledBody(properties: Record<string, PropertySchema>, typed: Record<string, unknown>) {
  const placeholder = (schema: PropertySchema): unknown => {
    if (schema.examples?.length) return schema.examples[0];
    if (schema.example !== undefined) return schema.example;
    if (schema.default !== undefined) return schema.default;
    const type: unknown = Array.isArray(schema.type) ? (schema.type as unknown[])[0] : schema.type;
    if (type === "boolean") return true;
    if (type === "number" || type === "integer") return 0;
    if (type === "array") return [];
    if (type === "object") return {};
    return "string";
  };
  return { ...Object.fromEntries(Object.entries(properties).map(([name, schema]) => [name, placeholder(schema)])), ...typed };
}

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

  it("gives every URL field Better Auth checks an example it accepts: the paths the site sends", () => {
    const fields: string[] = [];
    for (const [path, item] of Object.entries(document.paths)) {
      for (const [method, operation] of operationsOf(item)) {
        const properties = operation?.requestBody?.content["application/json"].schema.properties ?? {};
        for (const [name, property] of Object.entries(properties as Record<string, PropertySchema>)) {
          const example = URL_FIELD_EXAMPLES[name];
          if (example === undefined) continue;
          fields.push(`${method} ${path} ${name}`);
          expect(property.examples, `${method} ${path} ${name}`).toEqual([example]);
          expect(example.startsWith("/") && !example.startsWith("//"), `${name}: a relative path`).toBe(true);
        }
      }
    }
    expect(fields).toEqual(
      expect.arrayContaining([
        "post /sign-in/email callbackURL",
        "post /sign-up/email callbackURL",
        "post /sign-out callbackURL",
        "post /request-password-reset redirectTo",
        "post /sign-in/social errorCallbackURL",
      ]) as string[]
    );
  });

  it("signs up, signs in, signs out and asks for a reset with the bodies Swagger UI pre-fills", async () => {
    const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
      fetch(`${docsOn}/api/auth${path}`, {
        method: "POST",
        headers: { "content-type": "application/json", origin: "http://localhost:3000", ...headers },
        body: JSON.stringify(body),
      });
    const account = { email: "swagger@example.com", password: "correct-horse-battery" };

    const signUp = await post("/sign-up/email", prefilledBody(bodyProperties(document, "/sign-up/email"), {
      ...account,
      name: "Swagger Reader",
    }));
    expect(signUp.status).toBe(200);

    const signIn = await post("/sign-in/email", prefilledBody(bodyProperties(document, "/sign-in/email"), account));
    expect(signIn.status).toBe(200);
    const cookie = signIn.headers.getSetCookie().find((value) => value.startsWith("better-auth.session_token="));
    expect(cookie).toBeDefined();

    const signOut = await post("/sign-out", prefilledBody(bodyProperties(document, "/sign-out"), {}), {
      cookie: cookie!.split(";")[0]!,
    });
    expect(signOut.status).toBe(200);

    const reset = await post(
      "/request-password-reset",
      prefilledBody(bodyProperties(document, "/request-password-reset"), { email: account.email })
    );
    expect(reset.status).toBe(200);
  });

  it("would be refused without the examples: Swagger UI's placeholder isn't a callback URL Better Auth accepts", async () => {
    const response = await fetch(`${docsOn}/api/auth/sign-in/email`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000" },
      body: JSON.stringify({ email: "swagger@example.com", password: "correct-horse-battery", callbackURL: "string" }),
    });
    expect(response.status).toBe(403);
    expect(((await response.json()) as { code?: string }).code).toBe("INVALID_CALLBACK_URL");
  });
});
