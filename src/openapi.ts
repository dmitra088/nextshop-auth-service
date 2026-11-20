import type { Path } from "better-auth/plugins/open-api";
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

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

/** One path's operations without their `security`. */
function withoutSecurity(item: Path): Path {
  const operations: Path = {};
  for (const method of METHODS) {
    const operation = item[method];
    if (!operation) continue;
    const { security: _bearer, ...rest } = operation;
    operations[method] = rest;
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
    paths: Object.fromEntries(Object.entries(paths).map(([path, item]) => [path, withoutSecurity(item)])),
  };
}
