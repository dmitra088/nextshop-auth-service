import {
  errorBody,
  errorHandler,
  healthRouter,
  httpLogger,
  notFoundHandler,
  type Logger,
} from "@dmitra088/nextshop-service-kit";
import { toNodeHandler } from "better-auth/node";
import express, { type RequestHandler } from "express";
import type { Auth } from "./auth.js";
import { OPENAPI_PATH } from "./openapi.js";

/** Better Auth reads request bodies itself, with no size limit of its own. */
export const AUTH_BODY_LIMIT_BYTES = 64 * 1024;

/** Reset links carry their token in the path (`/api/auth/reset-password/<token>`); keep it out of the logs. */
export const redactAuthPath = (path: string) => path.replace(/^(\/api\/auth\/reset-password\/)[^/]+/, "$1[redacted]");

const limitBody =
  (maxBytes: number): RequestHandler =>
  (req, res, next) => {
    const length = Number(req.headers["content-length"] ?? 0);
    if (Number.isFinite(length) && length > maxBytes) {
      res.status(413).json(errorBody("payload_too_large", "The request body is too large."));
      return;
    }
    next();
  };

export type AppDeps = {
  auth: Pick<Auth, "handler">;
  sha: string;
  logger: Logger;
  /**
   * Builds the document GET /api/auth/openapi.json answers with (src/openapi.ts). index.ts passes it only while
   * API_DOCS_ENABLED is on; without it, the path is Better Auth's like any other, and Better Auth answers 404.
   */
  openApiDocument?: () => Promise<object>;
};

export function createApp({ auth, sha, logger, openApiDocument }: AppDeps): express.Express {
  const app = express();
  app.disable("x-powered-by");

  app.use(httpLogger(logger, { redactPath: redactAuthPath }));
  app.use(healthRouter({ service: "auth-service", sha }));

  // Ahead of Better Auth's catch-all below, which would take the path otherwise.
  if (openApiDocument) {
    app.get(OPENAPI_PATH, async (_req, res) => {
      res.set("Cache-Control", "private, no-store").json(await openApiDocument());
    });
  }

  // Better Auth parses its own bodies, so it is mounted before express.json(), which would consume the stream first.
  app.all("/api/auth/*splat", limitBody(AUTH_BODY_LIMIT_BYTES), toNodeHandler(auth));

  app.use(express.json({ limit: "100kb" }));
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
