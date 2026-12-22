<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./assets/logo/refusion-logo-dark.svg" />
    <img src="./assets/logo/refusion-logo.svg" alt="refusion" height="72" />
  </picture>
</p>
<p align="center">A fast, keyboard-first, self-hosted RSS reader.</p>

refusion is a web app for reading RSS and Atom feeds on your own server. It is a fork of [Fusion](https://github.com/0x2E/fusion), reshaped around how I read.

<p align="center">
  <img src="./assets/screenshots/panes.png" alt="Panes layout: sidebar, article list and the open article side by side" width="100%" />
</p>

## At a glance

- **Reading:** two layouts (drawer and panes), full article text or the original page on demand, your own CSS for a feed's pages, YouTube in the article view
- **New articles:** automatic checks and pull to refresh, with progress per feed
- **Filters:** hide (or show only) articles per feed, per folder or everywhere, with a live preview
- **Webhooks:** send each new article to ntfy, Pushover, Home Assistant or any HTTP receiver
- **Organising:** folders in your own order, mark all as read, OPML import and export
- **Search:** feeds and article text, with excerpts and Google Reader shortcuts
- **Self-hosting:** one binary and one SQLite file, Fever API for mobile apps, a PWA

## Features

### Reading

<p align="center">
  <img src="./assets/screenshots/drawer.png" alt="Drawer layout: the open article slides over the list" width="100%" />
</p>

- **Panes:** the open article sits in a third column beside the list on wide screens.
- **Drawer:** the article slides over the list. Narrower windows use it even if you choose Panes.
- **Full article and web page:** press `w` to fetch the whole article from the site, or `shift+w` to show the original page.
  - Per feed, "Open articles as" picks the view an article starts in. A view you turn off returns to that default.
  - For link blogs and aggregators, "Links open: Feed's own page" opens the item's page on the feed's site. That page is the post or the discussion, not the linked site.
- **Web page CSS:** use your own CSS to restyle a feed's pages in the web page view. Hide banners and sidebars, or set a calmer font. The editor in the feed's settings shows a live preview of the feed's newest article.
  - With CSS set, refusion always shows a copy that the server fetches. A site that leans heavily on scripts may not work there. If you delete the CSS, the original page comes back.
- **YouTube:** videos play inside the article view.
- **Mark as read:** when an article opens, after a few seconds, or never.
- **Typography:** articles sit in a centred reading column about 75 characters wide, with generous line spacing and headings that scale from the body text. The size control grows the title, metadata and body together, so the line length holds.
- **Text settings:** choose a sans, serif or mono face for articles, and relative ("3 hours ago") or absolute dates.

<p align="center">
  <img src="./assets/screenshots/feed-edit.png" alt="Edit feed dialog with the Open articles as, Links open and Web page CSS options" width="100%" />
</p>

<p align="center">
  <img src="./assets/screenshots/feed-css.png" alt="Web page CSS dialog: CSS on the left, a live preview of a restyled Hacker News thread on the right" width="100%" />
</p>

<p align="center">
  <img src="./assets/screenshots/web.png" alt="A Hacker News thread in the web page view, restyled with web page CSS to match the app" width="100%" />
</p>

### New articles

- **Pull to refresh:** pull down on the sidebar or the list, or press `r` for the current view and `shift+r` for every feed.
- **Progress:** each feed shows a spinner while refusion checks it, and a warning with the error when a check fails.
- **New-articles pill:** refusion counts articles that arrive while you read at the top of the list. The list stays where it is. Click the pill to load them.
- **Schedule:** refusion checks feeds in the background.

### Filters

<p align="center">
  <img src="./assets/screenshots/filter.png" alt="The filter dialog with two conditions and a live preview of the articles it would remove" width="100%" />
</p>

- **Feed filters:** remove or keep articles by title, content, URL, or whether they have pictures or video.
- **Conditions:** contains, is, begins with, ends with or a regular expression, joined by And or Or.
- **Live preview:** see which articles a filter would hide before you save it.
- **Folder filters:** remove or keep articles in every feed of a folder. A feed moved to another folder follows that folder's filter.
- **Global filter:** removes matching articles from every feed.
- **How filters combine:** an article passes through up to three filters: the global one, its folder's and its feed's.
  - If any of them hides the article, it stays hidden. No filter brings back what another hides, so order doesn't matter.
  - Example: a folder keeps only articles with "harbor" in the title, and one of its feeds removes "sponsored". The feed filter hides a sponsored harbor article. The folder filter hides an article about trains.
- **Counts:** on the feeds page, each feed shows its hidden articles per filter, with an icon for each.
  - An article that several filters would hide counts once, under the most specific one: feed, then folder, then global.
  - The tag in "Also show filtered articles" follows the same rule.
- **Hidden everywhere:** filtered articles stay out of lists, unread counts, search and Fever apps. In a single feed, "Also show filtered articles" brings them back, dimmed and tagged with the filter that hid them.
- **On and off:** switch a filter off in its dialog. It keeps its conditions and hides nothing.

### Webhooks

<p align="center">
  <img src="./assets/screenshots/webhooks.png" alt="The webhook editor with its on switch, the feeds it covers, the conditions and request folded, and a preview of the request with masked secrets" width="100%" />
</p>

- **One request per new article:** use it for phone notifications through ntfy or Pushover, or to send articles to Home Assistant or your own app.
- **Scope and conditions:** pick the folders and feeds a webhook covers. Conditions narrow that further, the same way as in filters. refusion does not send articles that a filter hides.
- **Your own request:** you set the method, URL, headers and body. The body is a template, and refusion escapes each value for the place it goes.
- **Secrets:** refusion never shows a saved token again, also when the token goes in the body.
- **Preview and test:** the editor shows the exact request for the newest article in scope. Send test sends it once.
- **Delivery:** refusion sends in the background and retries failed sends. Each webhook shows its last result.
- **On Manage feeds:** each folder and feed has a webhook icon. Click it to edit the webhooks that name that folder or feed, or to add one.
- **Details:** [`docs/webhooks.md`](./docs/webhooks.md) covers templates, the signature header, and example requests for ntfy and Pushover.

### Organising

<p align="center">
  <img src="./assets/screenshots/feeds.png" alt="Manage feeds: the global filter, the webhooks for all feeds, and folders and feeds with webhook buttons, filter buttons and hidden counts per filter" width="100%" />
</p>

- **Adding feeds:** paste a site's address and refusion finds its feeds. That also works for GitHub repos, GitHub users and subreddits.
- **Folders:** group feeds and collapse folders in the sidebar.
- **Reorder mode:** move folders and feeds up and down on the feeds page. The sidebar follows.
- **Mark all as read:** covers a whole feed or folder, including articles not loaded yet. Press `shift+a` or the checkmark.
- **OPML:** import and export your subscriptions.
- **Manage feeds** (`g f`): find a feed by name or URL, list only failing or paused ones, refresh all.
- **Per feed:** pause it, check it now, set its own interval or an HTTP proxy.

### Search and shortcuts

<p align="center">
  <img src="./assets/screenshots/search.png" alt="Search results with excerpts and the matched words in bold" width="100%" />
</p>

- **Search:** covers feeds and article text. Words match as prefixes (`kern` finds "kernel"), and all must match. Excerpts show the hits in bold.
- **Stars:** refusion saves starred articles as copies, so they survive when the feed or article is deleted.
- **Shortcuts:** Google Reader style (`j`/`k`, `m`, `s`, `g u`), and Inoreader style for the sidebar (`shift+n`/`shift+p`, `shift+x`).

<p align="center">
  <img src="./assets/screenshots/shortcuts.png" alt="The keyboard shortcuts dialog" width="100%" />
  <br /><em>Full list in the app: press <code>?</code></em>
</p>

### Self-hosting and apps

- **Deployment:** a single binary with one SQLite file.
- **Fever API:** connect Reeder, Unread, FeedMe and other apps. See [`docs/apps.md`](./docs/apps.md).
- **PWA:** install it on a phone or desktop (needs HTTPS). Chrome, Edge and Android show an Install button in Settings → About. On iPhone and iPad there is none: open refusion in Safari, tap Share, then Add to Home Screen.
- **Sign-in:** a password, or OIDC.
- **Synced settings:** preferences follow you between devices. A few stay per device: see [`preferences.ts`](./frontend/src/store/preferences.ts).
- **Languages:** English, Chinese, German, French, Spanish, Russian, Portuguese and Swedish.

## How it differs from Fusion

Fusion provides the core: feed parsing and discovery, unread tracking, bookmarks, search, keyboard shortcuts, the Fever API and the PWA. refusion adds:

- Panes layout, full article text, the web page view and YouTube playback
- Per-feed settings for which view articles open in, for links to the feed's own page, and custom CSS for the web page view
- Pull to refresh with progress per feed, and the new-articles pill
- Feed, folder and global filters
- Webhooks for new articles
- Finding feeds from a GitHub repo, a GitHub user or a subreddit
- Stars that show on the same article in every feed that carried it
- Reorder mode, search excerpts and the text settings
- Sidebar keyboard navigation, taken from the still-open upstream PR [#264](https://github.com/0x2E/fusion/pull/264)

I merge upstream changes in.

## Ideas from yarr

A few things here work the way [yarr](https://github.com/nkanaev/yarr) does them, because I liked them there:

- **Unread, All, Starred** is one switch at the top of the sidebar. It keeps the feed or folder you're in, and under Unread and Starred the sidebar shows only feeds with something to read. `g u`, `g a` and `g s` flip it from the keyboard.
- **Article rows:** feed, date and the read, star and open buttons on top, the title below, no summary.
- **Previous and next** sit beside the close button in the article view's top bar on desktop.
- **Infinite scroll** loads the next page only once scrolling stops near the bottom, so the list doesn't jump mid-fling.
- **Check progress:** a count of feeds checked so far, and a warning on each feed whose check failed.
- **Search** matches only the visible text of an article, never its HTML tags.

## Getting started

### Installation

Run the Docker image or a release binary. See [`docs/install.md`](./docs/install.md) for both, plus HTTPS, backups and moving over from Fusion. To build it yourself, see [Development](#development).

### Configuration

Settings are environment variables, listed with their defaults in [`.env.example`](./.env.example). They keep upstream's `FUSION_` prefix. Most setups only need `FUSION_PASSWORD`.

## Development

- The repo pins the Go and Node.js versions in [`backend/go.mod`](./backend/go.mod) and [`frontend/package.json`](./frontend/package.json). You also need pnpm.
- Build and test commands are in [`scripts.sh`](./scripts.sh), e.g. `./scripts.sh build`.

[Issues](https://github.com/nicnic-cc/refusion/issues) are welcome. I'm not taking pull requests.

## Credits

- [Fusion](https://github.com/0x2E/fusion) by Rook1e, which refusion is a fork of
- [yarr](https://github.com/nkanaev/yarr) by nkanaev, for the [ideas above](#ideas-from-yarr)
- Feed parsing by [gofeed](https://github.com/mmcdole/gofeed)

> [!NOTE]
> **Built with AI help.** Coding agents wrote most of what refusion adds to Fusion. I reviewed each change, tried it in the app, and kept or threw it out. It's a personal tool shaped around how I read, not a polished product. The reader itself has no AI in it, so no summaries or recommendations.
