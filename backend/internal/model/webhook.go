package model

import "github.com/0x2E/fusion/internal/filter"

type WebhookHeader struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

// WebhookScope is one folder or one feed a webhook covers: exactly one of
// GroupID and FeedID is set.
type WebhookScope struct {
	GroupID *int64 `json:"group_id,omitempty"`
	FeedID  *int64 `json:"feed_id,omitempty"`
}

// WebhookResult is the outcome of a webhook's latest send. StatusCode is 0
// when no response came back (network error, timeout).
type WebhookResult struct {
	StatusCode int    `json:"status_code"`
	Error      string `json:"error"`
	At         int64  `json:"at"`
	DurationMs int64  `json:"duration_ms"`
}

// WebhookInput is what a user edits. Secrets and SigningSecret hold
// real secret values: the API layer must hide them before answering.
type WebhookInput struct {
	Name        string          `json:"name"`
	Enabled     bool            `json:"enabled"`
	Method      string          `json:"method"`
	URL         string          `json:"url"`
	ContentType string          `json:"content_type"`
	Headers     []WebhookHeader `json:"headers"`
	Body        string          `json:"body"`
	// Secrets maps a name to its value; templates read it as .secrets.<name>.
	Secrets       map[string]string `json:"secrets"`
	SigningSecret string            `json:"signing_secret"`
	// Conditions nil means every new article in scope is sent.
	Conditions *filter.Rule `json:"conditions"`
	// ScopeAll covers every feed, and Scopes is then ignored by the sender.
	ScopeAll bool           `json:"scope_all"`
	Scopes   []WebhookScope `json:"scopes"`
}

// Webhook is a stored webhook. LastResult is nil until its first send ends.
type Webhook struct {
	ID int64 `json:"id"`
	WebhookInput
	LastResult *WebhookResult `json:"last_result"`
	CreatedAt  int64          `json:"created_at"`
	UpdatedAt  int64          `json:"updated_at"`
}
