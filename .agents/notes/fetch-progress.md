# Fetch progress (fork)

Pull to refresh, check progress, the "N new articles" pill and per-feed
check state. Code: `backend/internal/pull/progress.go`,
`backend/internal/handler/pull.go`, and in `frontend/src/`:
`store/pull.ts`, `queries/pull.ts`, `hooks/use-pull-*.ts`,
`hooks/use-list-pull.ts`, `hooks/use-new-articles.ts`. Decided 2026-10-10,
after reading how yarr does it.

## Gotchas

- **`next_check_at = 0` does not mean "due now".** It means "no schedule
  yet": `pullpolicy.ShouldSkip` falls back to `last_checked_at` + interval.
  And when a past due time survives a pass, `Puller.scheduleDelay` reads it
  as a failed state write and sleeps a full interval. To make a feed due
  in dev, set a time ~30 s ahead and restart the backend: its first pass
  sleeps until that time. Waking it with a feed `PATCH` (`updateFeed`
  calls `Wake()`) worked once and failed once on 2026-10-10, not
  investigated.
- **The sqlite3 CLI cannot delete or retitle items**: the `items_fts`
  triggers call `strip_html`, which only the Go app registers. To make a
  feed's items count as new again, change their `guid` (the dedup key is
  `feed_id, guid`); the old rows stay as duplicates.

## Live state

```
curl -s -b <session-cookie-jar> localhost:8080/api/pull/status
```
