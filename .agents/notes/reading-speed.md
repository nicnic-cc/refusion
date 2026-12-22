# Reading speed (fork)

Why the daily reading loop (switching feeds, scrolling, `j`/`k`, opening
and marking articles, cold start) is built the way it is. Decided
2026-10-12.

## How it was measured

200 invented feeds and ~47k articles, production build, headless Chrome
at 1440×900, CPU slowed 4×, median of 3 runs. "Input" is the Event Timing
duration from a key press or click to the next paint. The kit was
`.research/reading-perf/` (git-ignored, may be gone). Base runs drift
between sessions, so compare old and new binaries within one session.

## Where the time went (2026-10-12, before the fixes)

- **`j`: 112 ms per press**, 19 of 20 presses over 50 ms, and 1 of 20
  swallowed at the end of a page. With 500 rows loaded: 152 ms.
- **Feed click:** 136 ms input, 178 ms until the new list showed
  (255 ms with 100 ms of added network latency).
- **Reload to first row:** 262 ms (592 ms at +100 ms); cold start 603 ms
  (1148 ms).
- **A stale 500-row list** refetched all 50 pages one after another:
  2.5 s locally before new articles appeared.
- **Not slow:** scrolling, `m` and `Shift+A` had no long tasks.
