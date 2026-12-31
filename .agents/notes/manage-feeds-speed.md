# Manage feeds speed (fork)

Why Manage feeds (`/feeds`) is built the way it is to open without a
freeze. Decided 2026-10-12.

## How it was measured

200 feeds and ~47k articles, production build, CPU slowed 4×, page code
already loaded; the number is the main-thread freeze on open, median of
5 runs. The kit was `.research/feeds-perf/` (git-ignored, may be gone).
Base runs drift ~20 ms between sessions, so compare within one run.

## Where the time went (2026-10-12, before the fixes)

- **Open: ~730 ms** (~215 ms at normal CPU speed). Without the filter
  control in each row: ~460 ms. Without tooltips: ~515 ms. Layout and
  sidebar alone, no group cards: ~255 ms.
- **A second freeze of ~115 ms** about 1 s later, when the hidden counts
  arrived and every row's filter control redrew.
- **Not the server:** `/feeds` ~100 ms and `/filters/hidden-counts`
  ~60 ms, and neither blocks the first draw. No index work was done.

## Virtualization benchmark (2026-12-31)

200 feeds across 10 groups (one 120-feed group), 1440×900 viewport,
production build, headless Chromium, sidebar menu click to first feed
paint (`2×rAF`):

- **1× CPU:** Visit 1 (cold) 629 → 341 ms, Visit 2 (warm) 708 → 255 ms.
- **4× CPU:** Visit 1 (cold) 2,108 → 839 ms, Visit 2 (warm) 2,578 → 729 ms.
- **DOM (`<main>`):** 5,579 → 550 nodes, 838 → 80 SVGs, 687 → 66 buttons.
- **Mounted feed rows:** 15 on initial open, max 25 scrolling end to end.
