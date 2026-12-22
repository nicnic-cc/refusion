package store

import (
	"strings"
	"unicode"
)

const webhookExcerptLen = 300

// WebhookExcerpt returns the article's plain text, the same text the search
// index holds, cut to about 300 characters on a word boundary with "…" when
// cut. Notification receivers want a short preview, not HTML.
func WebhookExcerpt(content string) string {
	rs := []rune(extractVisibleText(content))
	if len(rs) <= webhookExcerptLen {
		return string(rs)
	}
	end := webhookExcerptLen
	for end > 0 && !unicode.IsSpace(rs[end]) {
		end--
	}
	// A single word longer than the limit is cut mid-word rather than dropped.
	if end == 0 {
		end = webhookExcerptLen
	}
	return strings.TrimRightFunc(string(rs[:end]), unicode.IsSpace) + ellipsis
}
