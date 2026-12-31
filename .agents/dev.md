# Development

See the [repository rules](../AGENTS.md) and [fork rules](fork.md).

## Local setup

Requirements (versions are pinned in-repo, not here):

- Go: [`backend/go.mod`](../backend/go.mod)
- Node.js: [`frontend/package.json`](../frontend/package.json) (`engines`)
- pnpm

Install dependencies:

```shell
# frontend
cd frontend && pnpm install
```

Backend uses Go modules and installs dependencies automatically via `go` tooling.

## Checks before committing

### Backend

```shell
cd backend
go test ./...
goimports -w .
go build -o /dev/null ./cmd/fusion
```

### Frontend

```shell
cd frontend
pnpm typecheck
pnpm test
pnpm run check:i18n
pnpm lint
pnpm build
```

If your change is scoped, you can run a smaller test subset first, but run
the relevant final checks before committing.

Full CI-equivalent run: `./scripts.sh test`.

## Live try

The user tries a change on the dev servers, never on a build.

- Frontend: the Vite dev server, so edits reload in place. Its `/api` proxy targets port 8080.
- Backend: `go run`, in anonymous mode. Sessions live in memory, so with a password every restart logs the user out.
- Restart the backend only after a Go change, and keep the same database, so the user's test data stays.

```shell
# backend/, with a database outside the repo
FUSION_DB_PATH=<scratch>/fusion.db FUSION_ALLOW_EMPTY_PASSWORD=true FUSION_PORT=8080 go run ./cmd/fusion
```

```shell
# frontend/
pnpm exec vite --host 0.0.0.0 --port <port>
```

For a live try over LAN HTTP, set `FUSION_CORS_ALLOWED_ORIGINS` on the dev backend to the exact frontend origin, including its port. Vite rewrites the upstream host, so the backend can reject writes while reads still work.

Add `FUSION_ALLOW_PRIVATE_FEEDS=true` for local test feeds. Add `FUSION_ALLOW_PRIVATE_WEBHOOKS=true` for local webhook receivers. Anonymous mode also refuses webhook edits without it.
