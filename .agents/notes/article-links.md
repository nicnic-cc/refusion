# Article links (fork)

Links that open one article in refusion from outside it, such as from a
webhook message, and the login that must not lose them. Code:
`backend/internal/config/public_url.go`, `backend/internal/model/article_link.go`,
`frontend/src/lib/return-path.ts`, the root guard in
`frontend/src/routes/__root.tsx` and the 401 handler in `frontend/src/main.tsx`. The variable is documented in
[`.env.example`](../../.env.example).
