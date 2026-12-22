# Webhooks (fork)

Why webhook requests are rendered the way they are. Code:
`backend/internal/webhook/render.go`.

## Escaping by context

- 2026-12-20 (user): requests are Go `text/template`, with values escaped by
  content type and position. The owner writes the URL, header values and body
  as templates. Method, header names and content type stay plain, because the
  content type picks the body's escaper.
- 2026-12-21 (agent): the escaper is appended to every printing action in the
  parse tree, the way `html/template` does it. Rejected: asking owners to pipe
  values through `json` or `urlquery` themselves. One forgotten pipe and an
  article title with a quote breaks the body, or a CR/LF adds a header.
- Literal template text is never escaped. That is what lets the owner write
  JSON punctuation, or a URL's own `?` and `&`, around the values.
- Each part gets one escaper for the whole part, not one per position inside
  it. A value inside a JSON number position is escaped as a string too, which
  is a no-op for digits. Rejected: a JSON or URL context parser like
  `html/template`'s, which is far more code than receivers need.
- In the URL, values are encoded with `url.QueryEscape` and `+` turned into
  `%20`. `PathEscape` would leave `&` and `?` alone, which split a query.
  A `+` means space only in a query, so `%20` is right in both path and query.
- 2026-12-21 (agent): `raw` prints a value unescaped, for owner-entered
  values like a server address kept in a secret, which escaping would break
  (`https%3A%2F%2F`). Only the last pipe step counts, so a helper after
  `raw` gets escaped again. Rejected: never escaping `.secrets`, because a
  secret inside a JSON body still needs JSON escaping.
- The parse tree decides what is raw: an action whose last step is `raw`.
  Rejected: a marked string type, which `default`, `or` and `with` passed
  on unchanged into a later step.
- Header values lose every control byte but tab. CR and LF would add a
  header, and `net/http` refuses the whole request for any other one.
- A missing key prints nothing, not `<no value>`, so `default` can replace
  it, instead of the words "no value" in a notification. `.secrets` is the
  exception, see Named secrets.
- Preview and the real send call the same `Render`, so what the editor shows
  is what is sent.

## Sending

Code: `backend/internal/webhook/sender.go`.

- 2026-12-20 (agent): one queue and one worker per webhook, so a slow
  receiver only delays its own webhook and never a pull. Each queue holds
  1000 waiting sends, because there is no per-pull cap on sends.
- The sender copies the pooled `httpc` client to set its own
  `CheckRedirect`. Changing the pooled client would stop feed fetches from
  following redirects. A redirect could lead anywhere the owner did not
  type, so a 3xx is a failure, and it is not retried.
- The SSRF guard is the dial-time check alone, with no up-front
  `ValidateRequestURL`. It sees the resolved address, so it covers both a
  typed LAN address and a name that resolves to one.
- Logs and stored errors carry the host only, never the full URL or header
  values. ntfy topics and Apprise keys sit in the URL path. Go quotes the
  whole URL in both parse and client errors, so both go through `stripURL`.
- 2026-12-21 (agent): a header that renders empty is not sent, so an
  optional token can be written as `{{with .secrets.token}}Bearer {{.}}{{end}}`.
- A 429 waits for the longer of the retry delay and `Retry-After`.
- 2026-12-21 (user): a `Retry-After` over 10 minutes fails the send at once.
  A long wait holds the webhook's queue, and past 1000 waiting sends new ones
  are dropped. A value too large for a `time.Duration` counts as over.
- A dropped queue cancels its send in flight and reports no result, since
  the webhook is disabled or gone.

## Dispatch from the puller

Code: `backend/internal/webhook/dispatch.go`, `backend/internal/pull/webhook.go`.

- 2026-12-21 (agent): `puller.go` changes by one call. The dispatcher hangs
  off the puller through `pull.AttachDispatcher`, kept in a map in the fork
  file, so upstream's `Puller` struct stays untouched.
- New articles are the feed's items above its highest id read just before
  the insert. Rejected: changing `BatchCreateItemsIgnore` to return ids,
  which is an upstream function. A lock spans read, insert and load, so a
  manual refresh during a scheduled pull cannot send the same article twice.
- 2026-12-20 (agent): a feed with no stored items is on its first pull and
  sends nothing. A feed whose articles were all deleted counts as new too.
- Hidden means not sent: any of `filtered`, `filtered_group` or
  `filtered_global` skips the article.
- Conditions always run as a Keep rule, whatever action is stored, because
  they pick what is sent.
- Enabled webhooks are parsed once and kept in memory. The API must call
  `Dispatcher.Reload` after each change. Reload drops the queue of a webhook
  that is no longer enabled.
- A pull in progress holds its own list of webhooks, so Reload also closes
  the dropped webhook's `dropped` channel. Each send carries it, and the
  sender's `Enqueue` checks it under its lock, so no queue starts after the
  drop. Rejected: holding the dispatcher's lock for the whole pull, which
  makes every API change wait for a slow pull.
- Reloads run one at a time, so an older store read never replaces a newer
  one.
- 2026-12-20 (user): `FUSION_ALLOW_PRIVATE_WEBHOOKS` is apart from
  `FUSION_ALLOW_PRIVATE_FEEDS`, because a webhook sends data out.

## API

Code: `backend/internal/handler/webhook.go`.

- 2026-12-21 (agent): responses never carry header values, secret values
  or the signing secret, only `value_set`, `secrets_set` and
  `signing_secret_set`. All header values count as secret, because a token
  header looks like any other.
- A draft's `null` keeps the saved value, so the editor can save without
  ever holding the secret. A header or secret left out is removed. An
  empty `signing_secret` removes it.
- A secret named with an empty value still counts as declared. Preview
  and Test then render, and only Save refuses it. Otherwise the error for
  the template reading it says "not declared" while the row is there. Rejected: an empty string meaning
  "keep", which leaves no way to clear a value.
- A draft's `id` fills the kept secrets for preview, test and create. Create
  uses it for Duplicate, which would otherwise lose every token.
- Preview masks every secret value in the URL, headers and body, in its
  raw, URL-escaped and JSON-escaped forms. A header whose value was kept is
  masked whole. A receiver may want a token in the URL path or the body, so
  masking headers alone would leak it.
- Preview parses each part on its own, because `webhook.Parse` stops at the
  first error and the editor marks every broken field.
- 2026-12-21 (user, approved requirement): in anonymous mode anyone who
  reaches the API could use refusion as an SSRF and spam relay. So create,
  update, enable and test answer 403 there, unless
  `FUSION_ALLOW_PRIVATE_WEBHOOKS` is true. List, get, disable and delete
  stay open, so a webhook can always be stopped.
- Preview answers 403 there too when the draft names a saved webhook. The caller writes the template, so `truncate` or `slice`
  would read a saved token piece by piece past the masker, which only knows
  whole values. A draft without an id reads nothing saved and stays open,
  so a new webhook can still be previewed.
- The handler gets the dispatcher and sender through `SetWebhooks`, kept in
  a map in the fork file, so upstream's `Handler` and `New` stay untouched.

## Editor page

Code: `frontend/src/routes/webhooks.lazy.tsx`, `frontend/src/components/webhook/`.

- The editor never holds a saved secret. A saved header value, secret or
  signing secret shows as a locked line, and keeping it sends `null`.
  The server matches kept values by header name, so a row keeps its saved
  value only while its name matches the saved one (trimmed, any case, as
  `CanonicalHeaderKey` matches). Any other name turns the locked line into
  an input, and Save waits for a value, because sending `""` would store
  an empty token. A saved secret's name is read-only for the same reason.
- The scope picker lists the empty default folder when the scope names it.
  The sidebar hides that folder, and so did the picker, which saved a
  scope the owner could neither see nor remove.
- With All feeds checked, the tree under it is disabled, not only dimmed.
  Dimmed boxes still took Tab, and Space on one turned All feeds off.
- Duplicate opens a create whose draft `id` is the original's, so the copy
  keeps the original's tokens without the page ever seeing them.
- Preview and Test send the unsaved draft, with the same `id`, so an edit
  can be tried before it is saved.
- 2026-12-22 (user): "Values you can use", folded under the body, lists
  every key with its value for the preview article. The server builds it
  with `webhook.Values` from the data templates read, so no list in the
  frontend has to be kept in step. It is sent even with template errors,
  when the owner needs the keys most.
- The conditions reuse the filter dialog's `ConditionEditor`
  (`frontend/src/components/feed/condition-editor.tsx`). The editor always
  sends them as a Keep rule, since they pick what is sent.
- 2026-12-21 (user): below Name, the editor folds into Feeds, Conditions,
  Request and Preview and test. One long form hid what a webhook does, and
  each header's one-line summary says it even while folded. Request starts
  open, because nothing else says where the webhook sends. A template
  error opens it, as the old Advanced fold did.
- There is no conditions checkbox: an empty list already means "send
  everything in scope" and saves as `null`. The filter dialog's first row
  has no remove button, so "Remove all conditions" is the way back.
- The list polls every 15 s. Sends end in the background after a pull, with
  retries, so no single event tells the page that a last result changed.

## Named secrets

Code: `secretCheck` in `backend/internal/webhook/render.go`,
`webhookSecretName` in `backend/internal/store/webhook.go`.

- 2026-12-22 (user): no bundled receivers, because Generic JSON already
  reaches ntfy, Apprise and Pushover. Each preset also tracked an outside
  API. `docs/webhooks.md` shows example requests instead.
- Secrets exist because some receivers take their token only in the body,
  as Pushover does. A header value is hidden, a body is not, so the token
  needs a place the API never returns.
- A name is a Go template identifier, so `.secrets.<name>` reaches every
  saved secret. The store rejects any other name.
- A template naming an undeclared secret fails to parse. Everything else
  keeps `missingkey=zero`, but a misspelt secret would quietly send an
  empty token and look like a receiver fault. The check walks the parse
  tree, so preview, test, save and dispatch all apply it.
- The check follows `{{with .secrets}}` and `index .secrets "<name>"`. Any
  other use of the whole map, such as `range` or passing it on, fails to
  parse, because the check could not tell which name it reads.
- Debug logs print rendered bodies, so a Debug log holds any secret placed
  in a body.
- The list shows the URL's host only, because topics and keys sit in the
  path.

## Coverage on Manage feeds

Code: `frontend/src/components/feed/webhook-coverage.tsx`.

- 2026-12-21 (user): coverage icons show only at the level the webhook
  names. All-feeds webhooks show once at the top.
- 2026-12-22 (user): the icon sits just before the filter icon, with the
  row's other actions, since a click now edits the webhook. After the name
  it read as part of the name.
- 2026-12-22 (user): every folder and feed row shows the icon, dimmed when
  no webhook names it, like the filter icon. A click on a dimmed one adds
  a webhook scoped to that row. Rejected: an empty slot of the icon's size,
  which kept the column but read as a missing icon. Rejected: hiding it,
  which left the row actions out of line.
- 2026-12-22 (user): switched-off webhooks stay on their rows, dimmed and
  marked "(off)", so a row whose only webhook is off doesn't offer to add
  one. Rows have no on/off switch, for webhooks or filters: switching
  happens in the dialog. The editor has its own switch, because it also
  opens from Manage feeds. It is a `StatusSwitch` on the Name row, the
  same control as in the filter dialog, and Save applies it. The footer has Delete for
  the same reason, through the dialog the Webhooks list uses.
- 2026-12-22 (user): a click on the icon edits the webhook on Manage feeds
  itself, so closing the editor returns to the list. Several webhooks open
  a menu of names first, which also names them on a phone, where tooltips
  never show.
- The markers reach the one mounted editor through a small store in the
  same file, so `feeds.lazy.tsx` gains one line instead of a provider.

## Decisions

From the bug-sweep fixes of 2026-12-22.

- 2026-12-22 (user): an empty content type keeps no body escaping. The
  content type picks the escaper, and a body with none is plain text.
- 2026-12-22 (agent): in anonymous mode the preview refuses a draft that
  names a saved webhook (an id in the body). A draft without an id reads
  nothing saved and stays allowed, because the default deployment runs
  anonymous and the new-webhook preview has no secret to leak.
- 2026-12-22 (agent): the sidebar chords check `isLayerOpen()` from
  `use-keyboard.ts`, as the other shortcut hooks do, so they wait while the
  webhook editor is open. The check skips mobile, where the sidebar is
  itself a Sheet.
- 2026-12-22 (agent): a header rename in the editor keeps the saved value
  only while the name is unchanged. Any other name change opens the value
  for input and never sends an empty value.
