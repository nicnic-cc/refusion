# Webhooks

A webhook sends one HTTP request for each new article in the feeds it covers. Use it for phone notifications through ntfy, Pushover or Apprise, or to feed another app. Manage webhooks on the **Webhooks** page, linked under **Manage feeds**. On Manage feeds, each folder and feed has a webhook icon beside its filter icon. It is full strength when a webhook names that folder or feed: click it to edit the webhook, or pick one when there are several. A dimmed icon means its webhooks are switched off, or that there are none, and then a click adds one. Switch a webhook on or off on the Webhooks page or in its editor.

## What gets sent

- Only new articles are sent, one request each. The first pull of a newly added feed sends nothing, so adding a feed doesn't flood you with its back catalogue.
- An article hidden by a filter is not sent.
- **Feeds** picks the folders and feeds a webhook covers. **Conditions** narrow that further, with the same matcher as filters. With no conditions, everything in the chosen feeds is sent.
- A failed send is retried 3 times, for network errors, HTTP 429 and 5xx answers. Redirects are not followed, so give the receiver's final address. Waiting retries live in memory and are lost when refusion restarts.
- Each webhook shows its last result only. Details of each send go to the logs.

The editor shows a live preview of the request for the newest article in scope. **Send test** sends that request once. Under the body, **Values you can use** lists every value a template can read, with its value for that article.

## Secrets

A secret holds a token the receiver needs, such as an access token or an API key. Add it under **Request**, in **Secrets**, with a name and a value. Templates read it as `{{.secrets.<name>}}`, in the URL, a header or the body.

- A name uses letters, digits and underscores, and doesn't start with a digit.
- A template that names a secret the webhook doesn't declare is an error. Preview, test and save all refuse it, so a typo can't send an empty token. Read each secret by its name, as `.secrets.token` or `index .secrets "token"`. A template that loops over `.secrets` is refused, because refusion can't check which name it reads.
- The preview shows each secret's value as `••••••`.

Secrets, header values and the signing secret are never shown again once saved. A saved one shows as "Saved · hidden" with Replace and Remove. Remove takes effect when you save, and Undo brings it back before that.

## Examples

A new webhook starts with a JSON body that carries the event, the article and its feed. Change the request to fit your receiver.

### ntfy

This publishes as JSON to the server root, with the topic in the body. The article title becomes the title, and a tap opens the article. See the [ntfy publish docs](https://docs.ntfy.sh/publish/).

- Method `POST`, URL `https://ntfy.sh`, content type `application/json`
- If the topic needs an access token, declare a secret named `token` and add the header `Authorization`: `Bearer {{.secrets.token}}`
- Body:

```
{
  "topic": "my-topic",
  "title": "{{.item.title}}",
  "message": "{{.item.excerpt | default .feed.name}}",
  "priority": 3,
  "click": "{{.item.link}}"
}
```

### Pushover

Pushover takes its application token and user key only in the body. Declare secrets named `token` and `user`. The body keeps the title and link label within Pushover's limits. See the [Pushover API docs](https://pushover.net/api).

- Method `POST`, URL `https://api.pushover.net/1/messages.json`, content type `application/json`
- Body:

```
{
  "token": "{{.secrets.token}}",
  "user": "{{.secrets.user}}",
  "title": "{{truncate 250 .item.title}}",
  "message": "{{.item.excerpt | default .feed.name}}",
  "url": "{{.item.link}}",
  "url_title": "{{truncate 100 .feed.name}}",
  "priority": 0
}
```

## Templates

The URL, header values and body are [Go templates](https://pkg.go.dev/text/template). Method, header names and content type are plain text.

| Value | Holds |
|---|---|
| `.event` | `new_item` |
| `.item.id`, `.item.title`, `.item.link` | the article |
| `.item.excerpt` | about 300 characters of the article as plain text |
| `.item.pub_date` | publication time in unix seconds, `0` when unknown |
| `.item.refusion_url` | a link that opens the article in refusion, empty unless `FUSION_PUBLIC_URL` is set |
| `.feed.id`, `.feed.name`, `.feed.link`, `.feed.group` | the article's feed and folder |
| `.secrets.<name>` | a secret the webhook declares, such as `.secrets.token` |

Functions:

- `date "2006-01-02" .item.pub_date` formats a time with a [Go layout](https://pkg.go.dev/time#pkg-constants).
- `truncate 80 .item.title` keeps the first 80 characters.
- `.item.excerpt | default .feed.name` uses the second value when the first is empty.
- `.secrets.server | raw` prints a value without escaping.

Every value is escaped for where it lands. In the URL it is URL-encoded. In a header, line breaks and other control characters are removed. In a JSON body it is JSON-escaped, so write only the quotes around it: `"title": "{{.item.title}}"`. An `application/x-www-form-urlencoded` body is form-encoded. The text you type around values is never escaped. That is why a server address kept in a secret needs `raw` at the start of the URL: escaped, `https://` would become `https%3A%2F%2F`.

## Signature

If a webhook has a signing secret, each request carries an `X-Refusion-Signature` header: `sha256=` and the hex HMAC-SHA256 of the exact body, keyed with the secret. Compute the same over the raw body before parsing it, and compare.

## Private addresses

By default webhooks can't reach private or localhost addresses, such as a ntfy server on your LAN. Set `FUSION_ALLOW_PRIVATE_WEBHOOKS=true` to allow them. It is separate from `FUSION_ALLOW_PRIVATE_FEEDS`, because a webhook sends data out. Both are in [`.env.example`](../.env.example).

Without a password or OIDC (anonymous mode), anyone who reaches refusion could make it send requests. So in that mode, creating, editing, switching on and testing webhooks is refused unless `FUSION_ALLOW_PRIVATE_WEBHOOKS` is true. The preview of a saved webhook is refused too, because a template could print part of its secrets. A new webhook's preview still works. Listing, switching off and deleting always work.
