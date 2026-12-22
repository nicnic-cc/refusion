package store

import (
	"errors"
	"strings"
	"testing"

	"github.com/0x2E/fusion/internal/filter"
	"github.com/0x2E/fusion/internal/model"
)

// TestWebhookStoreRoundTrip covers what the sender and API rely on: secrets
// and conditions survive a save, update replaces the scope rows, only enabled
// webhooks are listed for sending, and deleting a folder or feed drops its
// scope rows instead of failing on the foreign key.
func TestWebhookStoreRoundTrip(t *testing.T) {
	s, _ := setupTestDB(t)
	t.Cleanup(func() { closeStore(t, s) })

	news := mustCreateGroup(t, s, "News")
	tech := mustCreateGroup(t, s, "Tech")
	daily := mustCreateFeed(t, s, news.ID, "Daily", "https://daily.example/feed", "", "")
	gadgets := mustCreateFeed(t, s, tech.ID, "Gadgets", "https://gadgets.example/feed", "", "")

	rule := titleRule(filter.ActionKeep, "launch")
	in := model.WebhookInput{
		Name: "Phone", Enabled: true, Method: "POST",
		URL: "https://ntfy.example/{{.secrets.token}}", ContentType: "text/plain",
		Headers:    []model.WebhookHeader{{Name: "X-Priority", Value: "3"}},
		Body:       "{{.item.title}}",
		Secrets:    map[string]string{"token": "tk_invented"},
		Conditions: &rule,
		Scopes:     []model.WebhookScope{{GroupID: &news.ID}, {FeedID: &gadgets.ID}, {FeedID: &gadgets.ID}},
	}
	w, err := s.CreateWebhook(in)
	if err != nil {
		t.Fatal(err)
	}
	if w.Secrets["token"] != "tk_invented" || w.Conditions == nil || w.Conditions.Conditions[0].Value != "launch" {
		t.Errorf("secrets or conditions lost: %+v", w)
	}
	if len(w.Scopes) != 2 {
		t.Errorf("scopes = %d, want 2 (duplicate dropped)", len(w.Scopes))
	}
	if w.LastResult != nil {
		t.Errorf("new webhook has a last result: %+v", w.LastResult)
	}

	off := in
	off.Name, off.Enabled, off.Conditions, off.Scopes = "Off", false, nil, nil
	if _, err := s.CreateWebhook(off); err != nil {
		t.Fatal(err)
	}
	enabled, err := s.ListEnabledWebhooks()
	if err != nil {
		t.Fatal(err)
	}
	if len(enabled) != 1 || enabled[0].ID != w.ID || len(enabled[0].Scopes) != 2 {
		t.Fatalf("enabled list = %+v, want only %d with its 2 scopes", enabled, w.ID)
	}

	if err := s.RecordWebhookResult(w.ID, model.WebhookResult{StatusCode: 503, Error: "busy", At: 1700000000, DurationMs: 42}); err != nil {
		t.Fatal(err)
	}
	in.Scopes = []model.WebhookScope{{FeedID: &daily.ID}, {GroupID: &tech.ID}}
	in.Conditions = nil
	w, err = s.UpdateWebhook(w.ID, in)
	if err != nil {
		t.Fatal(err)
	}
	if len(w.Scopes) != 2 || w.Scopes[0].FeedID == nil || *w.Scopes[0].FeedID != daily.ID {
		t.Errorf("scopes after update = %+v, want feed %d and folder %d", w.Scopes, daily.ID, tech.ID)
	}
	if w.Conditions != nil {
		t.Errorf("conditions after clearing = %+v, want nil", w.Conditions)
	}
	if w.LastResult == nil || w.LastResult.StatusCode != 503 || w.LastResult.DurationMs != 42 {
		t.Errorf("last result = %+v, want 503 in 42 ms", w.LastResult)
	}

	if err := s.DeleteFeed(daily.ID); err != nil {
		t.Fatal(err)
	}
	if err := s.DeleteGroup(tech.ID); err != nil {
		t.Fatal(err)
	}
	if w, err = s.GetWebhook(w.ID); err != nil {
		t.Fatal(err)
	}
	if len(w.Scopes) != 0 {
		t.Errorf("scopes after deleting their feed and folder = %+v, want none", w.Scopes)
	}

	if err := s.DeleteWebhook(w.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := s.GetWebhook(w.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("get after delete: err = %v, want ErrNotFound", err)
	}

	bad := in
	bad.Scopes = []model.WebhookScope{{GroupID: &news.ID, FeedID: &gadgets.ID}}
	if _, err := s.CreateWebhook(bad); !errors.Is(err, ErrInvalid) {
		t.Errorf("scope with both ids: err = %v, want ErrInvalid", err)
	}
}

func TestWebhookExcerpt(t *testing.T) {
	long := strings.Repeat("word ", 100)
	cases := []struct {
		name, html, want string
	}{
		{"short text kept whole", "<p>Hello &amp; <b>welcome</b></p><script>x()</script>", "Hello & welcome"},
		{"cut on a word boundary", long, strings.TrimSpace(long[:300]) + "…"},
		{"one huge word cut hard", strings.Repeat("a", 400), strings.Repeat("a", 300) + "…"},
	}
	for _, c := range cases {
		if got := WebhookExcerpt(c.html); got != c.want {
			t.Errorf("%s: got %q, want %q", c.name, got, c.want)
		}
	}
}
