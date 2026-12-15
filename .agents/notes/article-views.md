# Article views (fork)

An open article shows one of three views: the feed's own text (`feed`), the
full article extracted from the site (`full`, key `w`), or the original web
page in an iframe (`web`, key `shift+w`). The state lives in
`frontend/src/hooks/use-article-view-state.ts`.

## Default view per feed

- Each feed picks the view its articles open in (`feeds.default_view`).
- A pick for one article is kept only while that article is open. The next
  article opens in its feed's default again.
- Pressing a view's key while it is showing leaves it for the feed's default,
  or for feed text when it already is the default (`lib/article-view.ts`).
- A failed full article load falls back the same way and shows a toast, so a
  feed whose default is `full` doesn't spin forever.
- Starred copies of deleted items (negative ids) only have feed text: there is
  no item for the server to fetch.

Breaking change (2026-10-12, migration 905): `default_view` replaced the
boolean `full_content` feed field. Stored `full_content = 1` became `full`.
API clients that send or read `full_content` must switch to `default_view`.

## Full article

`GET /items/:id/full-content` fetches the page and extracts the article with
readability on every open; nothing is stored, so the text is always the
site's current one. Per-site extraction rules are undecided.

## Web page

The iframe always loads our own route (`GET /items/:id/page`,
`getItemPage`), never the site directly:

- A page that allows framing and is https gets a redirect, so the real site
  loads as it is.
- Anything else is served as a copy with a CSP `sandbox` header (no
  `allow-same-origin`), so its scripts run in an opaque origin and cannot
  call our API with the session cookie. Plain http is copied too, since
  framing it would be mixed content.
- A feed with custom CSS (`feed_web_css`) is always copied, since a
  redirected page can't be changed. The copy's meta CSP tags are dropped so
  they can't block the injected style.
- The CSS editor's preview POSTs its unsaved draft (`css` form field) to the
  same route from a hidden form targeting the preview iframe, not `?css=`:
  encoded CSS in a URL hits proxy request-line limits (nginx: 8 KB). GET
  uses stored CSS only. Under the app's `no-referrer` policy that form POST
  carries `Origin: null`, so `corsMiddleware` lets `Sec-Fetch-Site:
  same-origin` past the `FUSION_CORS_ALLOWED_ORIGINS` check.
- Accepted cost: script-heavy sites may break in the opaque origin.
- The iframe is invisible (`opacity-0`) over the app's background until its
  `load` event (2026-12-15). Theming only the iframe's background still showed
  a white flash in Safari in dark mode, and a dark site flashed white until
  its stylesheet arrived. `next-themes` already sets `color-scheme` on
  `<html>`, which is what gives a page with no background an opaque white
  canvas, so `bg-white` stays on the iframe. The cost is that the page shows
  only once everything has loaded, not progressively, so a spinner fades in
  after 300 ms (a fast page never shows it). A `load` for `about:blank` is
  ignored.
- Trying this against a test site: the copy gets a `<base>` pointing at the
  site, so the site must be reachable from the browser. A `127.0.0.1` test
  site made its stylesheet fail to load in the browser and looked like a bug.

## Item permalink

Link blogs and aggregators point an item's main link at another site. The
item's own page on the feed's site (`items.permalink`) is opened instead when
the feed sets `open_permalink`; this applies to the open icon, the full
article and the web page. Decisions (2026-10-12):

- Generic, no per-site rules. Only looked for when the main link's host
  differs from the feed's site host; the first candidate on that host (or a
  subdomain) wins: RSS `<comments>`, item links, a URL GUID
  (`pull/permalink.go`).
- No links taken from the content: they picked tag or about pages.
- gofeed v1.4.0 drops RSS `<comments>` and Atom `rel="related"` links from its
  universal item, so both are added back by translator wrappers. Atom
  `rel="self"` entry links (the entry's own feed URL) are removed there.
- The insert keeps `ON CONFLICT DO NOTHING` (its row count is the new-items
  count); items stored earlier get their permalink by a separate `UPDATE`.

## Close button

The article header's X is an outlined button like the rest of that row:
it closes the article, a peer of prev/next. Dialog X buttons stay ghost:
they belong to the dialog's title, not to a row of actions
(2026-10-14).

## Decisions

- The open article renders in one centred column, 36em wide, at 18px on
  desktop and 17px on phones, with 1.6 leading. The fixed measure holds lines
  near 75 characters at every window size, and the size control scales the
  title, metadata and body together.
- Geist stays the default face. The Serif option uses a system reading stack,
  so no font ships with the app.
- Footnote ids and fragment hrefs take DOMPurify's `user-content-` prefix, and
  aria IDREFs are rewritten to match. A feed id could otherwise collide with
  an id the app renders.
- Image width and height survive only as positive integers up to 10000. Bigger
  or malformed values are dropped, and the existing `max-width` CSS limits the
  render, so a feed cannot distort the layout.
- Table colspan is kept from 1 to 1000 and rowspan from 1 to 65534. Other
  values are removed.
