# Game server (apps/server)

The online service for every platform: accounts, games, lobbies, chat and turn timers. Fastify 5 + Postgres 16.
Plan: "Iron Tide online: move from Game Center to our own server" (2026-12-19).

## Local

    podman run -d --name iron-tide-pg -p 5432:5432 -e POSTGRES_USER=game -e POSTGRES_PASSWORD=game \
      -e POSTGRES_DB=game_dev docker.io/library/postgres:16 && podman exec iron-tide-pg createdb -U game game_test
    pnpm --filter @game/server dev      # http://localhost:3001 (the web dev server proxies /api to it)
    pnpm --filter @game/server test     # uses game_test

## Schema changes

Migrations live in `apps/server/src/migrations.ts`. Append a new entry with the next id; never edit or reorder one
that has shipped. They run on deploy (the Railway pre-deploy command) and on boot, under an advisory lock.

## Hosting: Railway

Project **Iron Tide**, environments `staging` (deploys from `main` automatically) and `production` (promoted by
hand). Each has a `server` service and its own Postgres. The image is `apps/server/Dockerfile` (build context is the
repo root; it runs a single esbuild bundle). Service settings live in Railway, not the repo (Railway deprecated
`railway.json`; its replacement `.railway/railway.ts` can adopt them later):

| Setting | Value |
| --- | --- |
| Dockerfile path | `apps/server/Dockerfile` |
| Pre-deploy command | `node server.mjs migrate` |
| Healthcheck | `/health`, 60 s |
| Restart | on failure, 5 retries |
| Watch paths | `apps/server/**`, `packages/engine/**`, `pnpm-lock.yaml`, `package.json` |

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `NODE_ENV` | `production` |
| `APP_URL` | public web URL used in emails |
| `CORS_ORIGINS` | comma-separated browser origins allowed to call the API |
| `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM` | `http` + Resend key; without them mail goes to the `outbox` table only |
| `RATE_LIMIT_PER_MIN`, `AUTH_RATE_LIMIT_PER_MIN` | optional, default 300 and 10 |

Secrets are set in Railway only, never committed.

Staging: https://server-staging-1a4c516f.up.railway.app (`/health`). Manual deploy of the working tree:
`railway up --service server --environment staging --ci` (`.railwayignore` keeps iOS and art out of the upload).

## Privacy rules for server code

- Logs carry method, path (no query string) and status only: no IPs, user agents or auth headers.
- The client IP is used in memory for rate limiting and never stored.
- Session tokens are stored as sha256 hashes.
