# nextshop-auth-service

[![CI](https://github.com/dmitra088/nextshop-auth-service/actions/workflows/ci.yml/badge.svg)](https://github.com/dmitra088/nextshop-auth-service/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

> Part of **[NextShop](https://github.com/dmitra088/nextshop-infra)**: Next.js 16 multi-zone microfrontends with Express 5 + PostgreSQL
> services. [Live demo](https://140-245-254-0.sslip.io) · [Architecture](https://github.com/dmitra088/nextshop-infra/blob/main/docs/architecture.md) ·
> [All eleven repos](https://github.com/dmitra088/nextshop-infra#repos)

NextShop's auth API: [Better Auth](https://better-auth.com) 1.7.10 on Express 5 and PostgreSQL. It serves
`/api/auth/*` behind the gateway (Caddy) and owns the `better-auth.session_token` cookie that every zone shares.

- Customers sign in with **Google** or **email and password**, including sign-up and reset password.
- Sign-up is **invite-only**: `CUSTOMER_EMAIL_ALLOWLIST`.
- **Admins** are created only by the `create-admin` script, never over HTTP.
- Health: `GET /api/auth/ok` (Better Auth's, used through the gateway) and `GET /healthz` →
  `{"ok":true,"service":"auth-service","sha":"<GIT_SHA>"}` (internal, Docker healthcheck).

## Install

`@dmitra088/nextshop-service-kit` comes from GitHub Packages, which needs a token even for your own private packages.
`.npmrc` reads it from `NODE_AUTH_TOKEN`, and the GitHub CLI's token works (it has `read:packages`):

```powershell
# PowerShell (the variable lasts for this terminal only)
$env:NODE_AUTH_TOKEN = gh auth token
npm ci
```

```sh
# Git Bash, macOS, Linux
NODE_AUTH_TOKEN=$(gh auth token) npm ci
```

Without it npm stops with `E401 Unauthorized … nextshop-service-kit`. If a failed install leaves a half-written
`node_modules` that Windows won't let npm remove (`EPERM`), close editors using the folder, delete `node_modules` and
run the install again.

On its own this repo runs only auth-service (it also needs the workspace's Postgres), at http://localhost:4000. To run the whole site, clone
[nextshop-infra](https://github.com/dmitra088/nextshop-infra), the workspace root: `npm run clone` there fetches every
repo into place, then `npm install` (with the same token) and `npm run dev` serve it at http://localhost:3000.

## Configuration

All configuration is runtime env, validated with zod at startup; a bad value prints a list and exits 1. Template:
[`.env.example`](.env.example).

| Var | Default | Notes |
|---|---|---|
| `PORT` | `4000` | |
| `PUBLIC_URL` | (required) | The **gateway origin**, which becomes Better Auth's `baseURL` and its only trusted origin. Locally `http://localhost:3000`; in production `https://140-245-254-0.sslip.io` on the Oracle VM (`https://dXXXX.cloudfront.net` on AWS). Never `:4000`. |
| `BETTER_AUTH_SECRET` | (required) | At least 32 characters. Generate once and keep it: changing it signs everyone out and makes stored OAuth tokens unreadable. |
| `DATABASE_URL` | (required) | `postgres://auth_user:auth_dev_password@127.0.0.1:55432/auth_db` locally. |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | unset | Both or neither. Without them the Google provider is off. |
| `CUSTOMER_EMAIL_ALLOWLIST` | empty | Comma-separated, case-insensitive. Empty lets everyone register (development only); required in production. |
| `MAIL_TRANSPORT` | `console` | `console` (log only) or `ses`. |
| `MAIL_FROM` | `NextShop <no-reply@nextshop.local>` | Required for `ses`: a sender identity verified in SES. |
| `MAIL_OUTBOX_FILE` | unset | Dev only (refused when `NODE_ENV=production`). The console transport appends each email here as one JSON line. |
| `AWS_REGION` | unset | Required for `ses`. |
| `API_DOCS_ENABLED` | on outside production, off in production | `true` or `false`; empty keeps the default. Serves `GET /api/auth/openapi.json` ([API docs](#api-docs)). |
| `LOG_LEVEL` | `info` | pino level. |
| `NODE_ENV` | `development` | `production` in the image. Better Auth rate-limits only in production. |
| `GIT_SHA` | `dev` | Baked into the image from the build arg; reported by `/healthz`. |

## Local development

Prerequisites: Docker Desktop. The workspace's dev compose runs Postgres on `127.0.0.1:55432` and creates `auth_db`
and its owner role.

```sh
# from the workspace root
npm run gateway:up                       # Caddy on :3000 + Postgres on :55432
cp services/auth-service/.env.example services/auth-service/.env   # then set BETTER_AUTH_SECRET
npm run build -w packages/service-kit
npm run dev -w services/auth-service     # tsx watch, loads .env
```

`npm run dev` at the root starts everything, auth-service included.

On startup the service waits for Postgres (up to 30 s), takes a Postgres advisory lock, logs the migration plan,
creates or updates Better Auth's tables (`user`, `session`, `account`, `verification`, plus the admin plugin's
columns), and then listens. A failed migration exits 1.

### Emails in development

With `MAIL_TRANSPORT=console`, each email is logged with its link:

```json
{"level":"info","service":"auth-service","mail":{"kind":"reset-password","to":"priya@example.com","subject":"Reset your NextShop password","url":"http://localhost:3000/api/auth/reset-password/<token>?callbackURL=%2Freset-password"},"msg":"[mail] \"Reset your NextShop password\" for priya@example.com → http://localhost:3000/api/auth/reset-password/<token>?callbackURL=%2Freset-password"}
```

With `MAIL_OUTBOX_FILE=.mail/outbox.jsonl` (relative to the service folder when started by `npm run dev`), each email
is also appended there as one line. The line is written before the HTTP response goes out:

```json
{"at":"2026-10-16T17:24:52.033Z","from":"NextShop <no-reply@nextshop.local>","kind":"reset-password","to":"priya@example.com","subject":"Reset your NextShop password","text":"...","html":"...","url":"http://localhost:3000/api/auth/reset-password/<token>?callbackURL=%2Freset-password"}
```

Opening `url` makes Better Auth redirect to `/reset-password?token=<token>` (or `?error=INVALID_TOKEN` once it has
expired after one hour or been used). The page then calls `resetPassword({ newPassword, token })`.

## What the zones can rely on

All Better Auth calls come from the browser through `authClient` (same origin, so `Origin` is sent).

| Situation | What happens |
|---|---|
| Email sign-up for an uninvited address | `403 {"code":"not_invited","message":"NextShop is invite-only right now."}` |
| Google sign-up, or a returning Google sign-in, for an uninvited address | Redirect to `errorCallbackURL` (or `/login`) with `?error=not_invited` |
| Google sign-in for an email that already has a password account (account linking is off) | Redirect with `?error=account_not_linked`. `/login` shows "That email uses a password — sign in with email instead." |
| Wrong email or password | `401 {"code":"INVALID_EMAIL_OR_PASSWORD"}` |
| Sign-up for an email that already exists | `422 {"code":"USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL"}` |
| Password under 8 characters | `400 {"code":"PASSWORD_TOO_SHORT"}` |
| `request-password-reset` | Always `200` with the same message, whether or not the email has an account. The send isn't awaited, so the timing doesn't reveal it either. |
| Successful reset | All of that user's sessions are revoked (`revokeSessionsOnPasswordReset`). |
| Any OAuth error without its own `errorCallbackURL` | Redirect to `PUBLIC_URL/login?error=<code>` (`onAPIError.errorURL`). |
| `GET /api/auth/get-session?disableRefresh=true` | `null` or `{ session, user }`. `user.role` is `"user"` or `"admin"` (comma-separated when several). |

Sessions last 7 days and refresh once a day of use. The cookie is `better-auth.session_token` (HttpOnly,
SameSite=Lax; `__Secure-` prefixed and `Secure` when `PUBLIC_URL` is https).

## API docs

While `API_DOCS_ENABLED` is on (the default outside production), `GET /api/auth/openapi.json` serves an OpenAPI 3.1
document of every Better Auth endpoint this service answers. The workspace's dev gateway shows it in Swagger UI at
http://localhost:3000/api/docs, next to catalog-service's and order-service's.

- Better Auth's `openAPI` plugin generates it at runtime (`auth.api.generateOpenAPISchema()`), so it follows the
  installed Better Auth version. `src/openapi.ts` then corrects it for this service: no bearer or API-key security
  declarations (there's no bearer plugin here, and the browser sends the session cookie by itself), the relative server
  `/api/auth`, examples on the redirect-target fields (below), and `info` naming auth-service.
- The disabled admin paths below are left out, because the generator skips `disabledPaths`.
- The plugin's own routes, `/api/auth/open-api/generate-schema` and `/api/auth/reference`, are in `disabledPaths` too,
  so they answer 404 everywhere (`DISABLED_OPENAPI_PATHS` in `src/auth.ts`). The plugin adds no tables or hooks.
- To try a signed-in endpoint, sign in first, on the site or with Try it out on `POST /sign-in/email`: type an email
  and password into the pre-filled body and leave the rest. Calls from http://localhost:3000/api/docs are
  same-origin, so the browser sends the cookie and Better Auth's `Origin` check passes.
- Better Auth also checks the redirect targets in a body (`callbackURL`, `newUserCallbackURL`, `errorCallbackURL`,
  `redirectTo`): each must be a relative path or on a trusted origin. Swagger UI pre-fills a plain string field with
  `"string"`, which would answer 403 `INVALID_CALLBACK_URL`. So `src/openapi.ts` gives those fields examples, the
  paths the site itself sends (`URL_FIELD_EXAMPLES`: `/`, `/login`, `/reset-password`), and Swagger UI pre-fills those
  instead.

## Admins

Admins are email/password users with role `admin`. They sign in at `/admin/login`. The script runs migrations first,
then calls `auth.api.createUser({ role: "admin" })` in-process, which bypasses the allowlist. It asks for the password
twice in a hidden prompt (at least 12 characters). There is no `--password` flag, so the password never lands in shell
history or Session Manager logs.

**Locally** (from `services/auth-service`, with `.env` and Postgres up):

```sh
npm run admin:create -- --email you@example.com --name "Your Name"
```

Run it from `services/auth-service`, or from the workspace root with the same command (the root script forwards the
flags).

In Git Bash (mintty) there's no TTY for the hidden prompt: use PowerShell, or prefix with `winpty`. For scripted
setup and the e2e suite, build first, then pipe the password and pass `--password-stdin`. Run directly with `node`,
the script reads its configuration from the environment, so load `.env` explicitly:

```sh
npm run build
printf '%s\n' "$ADMIN_PASSWORD" | node --env-file=.env dist/scripts/create-admin.js --email admin@nextshop.test --name Admin --password-stdin
```

**In production**, run it inside the running container on the host. On AWS, from a Session Manager shell on the
instance (nextshop-infra's `docs/deploy.md`, step 10):

```sh
sudo -i
cd /opt/nextshop
docker compose --env-file /srv/nextshop/images.env exec -it auth-service \
  node dist/scripts/create-admin.js --email you@example.com --name "Your Name"
```

On the Oracle VM that runs the live demo, SSH in instead: the compose command there also names the VM's override file
(`deploy/vps/README.md` in nextshop-infra, step 6).

Exit codes: `0` created, `1` failed (database, migration), `2` bad input, `3` an account with that email already
exists (nothing is changed).

These admin-plugin endpoints are **disabled over HTTP** (`disabledPaths`, 404 even for an admin), so nobody can mint an
admin through the API: `/admin/create-user`, `/admin/set-role`, `/admin/update-user` (its `data.role` grants roles
too), `/admin/impersonate-user`, `/admin/stop-impersonating`. `/admin/set-user-password` and `/admin/remove-user` are
off too, so a stolen admin session can't take over or delete customer accounts. The rest, such as `list-users` for the
admin zone's customer list, still require an admin session.

## Security notes

- **CSRF.** Better Auth checks `Origin` against `PUBLIC_URL` on every cookie-carrying write and blocks cross-site
  form logins. Better Auth switches these checks off when `NODE_ENV=test` or `TEST` is set; NextShop pins them on
  (`advanced.disableOriginCheck: false`, `disableCSRFCheck: false`).
- **Rate limits** (Better Auth defaults, production only): 3 requests per 10 s per IP on `/sign-in*` and `/sign-up*`,
  3 per minute on `/request-password-reset`, and 100 per 10 s elsewhere. `/get-session` gets 300 per 10 s because
  every zone reads it on each render. The client IP comes from a **single-value** `X-Forwarded-For`, so the gateway
  must set it to the client address. Zones forward the incoming header on their server-side session lookups.
- **Account linking is off**, so a Google identity can never attach to an existing password or admin account.
  OAuth tokens are encrypted at rest.
- **Request bodies** to `/api/auth/*` are capped at 64 KB (Better Auth applies no limit of its own).
- **Logs** carry method, path and status only. There are no headers or query strings, reset tokens in paths are
  redacted, and emails in refusals are masked.

## Production notes

- SES (on AWS): the transport uses the AWS SDK's default credential chain, which there means the EC2 instance role.
  Containers reach IMDSv2 only if the instance's metadata **hop limit is at least 2**. In the SES sandbox, mail goes
  only to verified addresses. The Oracle VM that runs the live demo today has no SES: there `MAIL_TRANSPORT` is
  `console`, so reset links appear only in the container log.
- nextshop-infra's `deploy/bin/render-env.sh` writes this service's env file, from SSM (`/nextshop/prod/*`) on AWS or
  from `/etc/nextshop/secrets.env` on the VM. Only auth-service gets `BETTER_AUTH_SECRET` and the Google secret.
- Memory cap 192 MB. Graceful shutdown on SIGTERM: in-flight requests finish, the pool closes, exit 0.

## Docker

```sh
docker build --secret id=npm_token,env=NODE_AUTH_TOKEN --build-arg GIT_SHA=$(git rev-parse HEAD) -t nextshop/auth-service .
```

Multi-stage on `node:24-alpine`: `npm ci` with the GitHub Packages token as a BuildKit secret, `tsc`,
`npm prune --omit=dev --omit=optional`. The runtime stage runs as the non-root `node` user with `ENV PORT=4000` and a
Node `fetch` healthcheck on `/healthz`, then starts with `CMD ["node","dist/index.js"]`. The deploy workflow builds it
for the deploy target's platform: linux/amd64 for the Oracle VM, linux/arm64 on AWS.

## Scripts

| Script | |
|---|---|
| `npm run dev` | tsx watch with `.env` |
| `npm run build` | clean, then `tsc -p tsconfig.build.json` → `dist/` |
| `npm start` | `node dist/index.js` |
| `npm run admin:create` | create an admin (see above) |
| `npm run lint` / `typecheck` / `test` | ESLint (type-aware), `tsc --noEmit`, vitest |

The tests cover the allowlist decision, env parsing, the mailers and templates, `create-admin` argument and password
rules, the Express wiring, and an end-to-end pass over HTTP against Better Auth's in-memory adapter: invite-only
sign-up, role injection, server-side admin creation, disabled admin paths, reset email and the origin check.

## CI/CD

- `ci.yml` runs on pull requests (and manually): `npm ci` (GitHub Packages via `GITHUB_TOKEN`), lint, typecheck, test,
  build.
- `deploy.yml` runs on push to `main` when the repo variable `DEPLOY_ENABLED` is `true`. It calls
  `dmitra088/nextshop-infra/.github/workflows/deploy-app.yml@main` with `app: auth-service` and
  `health-path: /api/auth/ok`.

## License

[MIT](LICENSE) © 2026 Debjoy Mitra
