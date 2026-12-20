# Article links (fork)

Links that open one article in refusion from outside it, such as from a
webhook message, and the login that must not lose them. Code:
`backend/internal/config/public_url.go`, `backend/internal/model/article_link.go`,
`frontend/src/lib/return-path.ts`, the root guard in
`frontend/src/routes/__root.tsx` and the 401 handler in `frontend/src/main.tsx`. The variable is documented in
[`.env.example`](../../.env.example).

## Decisions

- 2026-12-20 (user): the public address comes from `FUSION_PUBLIC_URL`.
  Messages are sent from the background, with no request to take the host
  from. Rejected: remembering the origin of the last logged-in request, which
  is wrong behind some proxies and empty after a restart.
- 2026-12-20 (user): built before the webhooks epic and shipped in the same
  release, so webhooks can offer the link from the start.
- 2026-12-20 (agent): links use the existing `/feeds/<feedId>/all?article=<id>`
  route. `all` keeps the article visible after it is read. A link without the
  feed route (`/?article=<id>`) opens nothing.
- 2026-12-20 (agent): a trailing slash on the public URL is ignored, and a
  value that is not an http(s) URL stops startup, so a typo can't spread
  broken links.
- 2026-12-20 (agent): the page asked for before login is kept in
  `sessionStorage` and taken by the root route guard after login. Both logins
  land on a guarded route, the OIDC callback on `/`, so OIDC needs no backend
  change. Rejected: carrying it in the signed OIDC pending cookie, which
  changes upstream backend files for the same result.
- 2026-12-20 (agent): the stored path is checked as same-origin again when
  read, before any redirect.
- 2026-12-20 (user): a session that expires mid-use also keeps the page. The
  global 401 handler (`sendToLogin`, registered in `frontend/src/main.tsx`)
  stores it before going to `/login`, and the same root guard returns to it.
