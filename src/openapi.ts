import type { OpenAPISchema, Path } from "better-auth/plugins/open-api";
import type { Auth } from "./auth.js";

/**
 * auth-service's OpenAPI document, for the dev gateway's Swagger UI (http://localhost:3000/api/docs). app.ts mounts it
 * ahead of Better Auth's catch-all, and only when index.ts hands it a document, which it does while API_DOCS_ENABLED
 * is on.
 */
export const OPENAPI_PATH = "/api/auth/openapi.json";

/** Better Auth's basePath (auth.ts), as a relative server URL: Try it out then stays on the docs' own origin. */
const SERVER_URL = "/api/auth";

const DESCRIPTION =
  "NextShop's sign-in API: Better Auth's endpoints and its admin plugin's, as Better Auth's openAPI plugin " +
  "generates them at runtime. Endpoints that need a session read the better-auth.session_token cookie that sign-in " +
  "sets, and the browser sends it on every same-origin call: sign in first, with POST /sign-in/email here or on the " +
  "site. The admin endpoints that could mint an admin, impersonate someone or take over an account are switched off " +
  "and left out.";

/**
 * What Swagger UI should pre-fill in the request-body fields Better Auth checks as redirect targets: the paths the site
 * itself sends (contracts.md §6). Without an example, Swagger UI fills a string field with "string", which Better
 * Auth's origin check refuses: a callback URL must be relative or on a trusted origin. Signing in from the docs with
 * the pre-filled body would then answer 403 INVALID_CALLBACK_URL (or INVALID_REDIRECT_URL).
 */
export const URL_FIELD_EXAMPLES: Readonly<Record<string, string>> = {
  callbackURL: "/",
  newUserCallbackURL: "/",
  errorCallbackURL: "/login",
  redirectTo: "/reset-password",
};

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

type Operation = NonNullable<Path["get"]>;
/** OpenAPI 3.1 is JSON Schema 2020-12, whose `examples` Better Auth's type leaves out. */
type Schema = OpenAPISchema & { examples?: unknown[] };

/** A copy of the JSON body with `examples` on each URL field; Better Auth's own objects are never changed. */
function withUrlExamples(body: Operation["requestBody"]): Operation["requestBody"] {
  const schema = body?.content["application/json"]?.schema;
  if (!body || !schema?.properties) return body;
  const properties = Object.fromEntries(
    Object.entries(schema.properties).map(([name, property]): [string, Schema] => {
      const example = URL_FIELD_EXAMPLES[name];
      return [name, example === undefined ? property : { ...property, examples: [example] }];
    })
  );
  return { ...body, content: { "application/json": { schema: { ...schema, properties } } } };
}

/** One path's operations without their `security`, with examples on the URL fields of their bodies. */
function forThisService(item: Path): Path {
  const operations: Path = {};
  for (const method of METHODS) {
    const operation = item[method];
    if (!operation) continue;
    const { security: _bearer, requestBody, ...rest } = operation;
    operations[method] = requestBody ? { ...rest, requestBody: withUrlExamples(requestBody) } : rest;
  }
  return operations;
}

/**
 * Better Auth's generated document, corrected for this service:
 *
 * - **No security declarations.** The generator puts `bearerAuth` on every operation and an `apiKeyCookie` cookie on
 *   the document, but there's no bearer plugin here, and the session cookie is `better-auth.session_token`, which the
 *   browser sends by itself (Swagger UI can't set cookies anyway).
 * - **A relative server**, `/api/auth`, in place of the absolute `PUBLIC_URL` one.
 * - **Examples on the URL fields** (`URL_FIELD_EXAMPLES`), so the body Swagger UI pre-fills passes Better Auth's
 *   origin check once the reader types in an email and password.
 * - **`info`** names the service.
 *
 * The disabled paths are already missing: the generator skips `disabledPaths`.
 */
export async function authOpenApiDocument(auth: Pick<Auth, "api">, version: string) {
  const document = await auth.api.generateOpenAPISchema();
  const { security: _security, servers: _servers, info: _info, components, paths, ...rest } = document;
  return {
    ...rest,
    info: { title: "auth-service", version, description: DESCRIPTION },
    servers: [{ url: SERVER_URL }],
    components: { schemas: components.schemas },
    paths: Object.fromEntries(Object.entries(paths).map(([path, item]) => [path, forThisService(item)])),
  };
}
