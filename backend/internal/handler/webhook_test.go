package handler

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"testing"

	"github.com/0x2E/fusion/internal/model"
	"github.com/0x2E/fusion/internal/store"
	"github.com/0x2E/fusion/internal/webhook"
	"github.com/gin-gonic/gin"
)

type recordingWebhookQueue struct {
	mu    sync.Mutex
	sends []webhook.Send
}

func (q *recordingWebhookQueue) Enqueue(_ int64, s webhook.Send) bool {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.sends = append(q.sends, s)
	return true
}

func (q *recordingWebhookQueue) Drop(int64) {}

type recordingTestSender struct {
	sends []webhook.Send
}

func (s *recordingTestSender) SendOnce(_ context.Context, send webhook.Send) webhook.TestResult {
	s.sends = append(s.sends, send)
	return webhook.TestResult{StatusCode: 204, DurationMs: 3}
}

var webhookJSONHeader = map[string]string{"Content-Type": "application/json"}

func newWebhookTestHandler(t *testing.T, allowPrivate bool) (*Handler, *store.Store, *webhook.Dispatcher, *recordingWebhookQueue, *recordingTestSender) {
	t.Helper()
	h, st := newAnonTestHandler(t, &recordingPuller{})
	queue := &recordingWebhookQueue{}
	d, err := webhook.NewDispatcher(st, queue, "")
	if err != nil {
		t.Fatalf("NewDispatcher: %v", err)
	}
	sender := &recordingTestSender{}
	h.SetWebhooks(d, sender, allowPrivate)
	return h, st, d, queue, sender
}

func decodeWebhookData[T any](t *testing.T, body []byte) T {
	t.Helper()
	var payload struct {
		Data T `json:"data"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		t.Fatalf("decode %s: %v", body, err)
	}
	return payload.Data
}

func webhookDraft(extra gin.H) gin.H {
	d := gin.H{
		"name":         "Hook",
		"method":       "POST",
		"url":          "https://hooks.example.com/{{.feed.name}}",
		"content_type": "application/json",
		"headers":      []gin.H{},
		"body":         `{"title":"{{.item.title}}"}`,
		"scope_all":    true,
	}
	for k, v := range extra {
		d[k] = v
	}
	return d
}

func TestWebhookPreview(t *testing.T) {
	h, st, d, queue, _ := newWebhookTestHandler(t, true)
	router := h.SetupRouter()

	feed, err := st.CreateFeed(1, "Tech & Co", "https://example.com/feed.xml", "", "", nil, "feed")
	if err != nil {
		t.Fatalf("CreateFeed: %v", err)
	}
	if _, err := st.BatchCreateItemsIgnore(feed.ID, []store.BatchCreateItemInput{
		{GUID: "old", Title: "Older", Link: "https://example.com/1", Content: "<p>one</p>", PubDate: 100},
		{GUID: "new", Title: `Say "hi"`, Link: "https://example.com/2", Content: "<p>two</p>", PubDate: 200},
	}); err != nil {
		t.Fatalf("BatchCreateItemsIgnore: %v", err)
	}

	t.Run("matches what the dispatcher sends", func(t *testing.T) {
		draft := webhookDraft(gin.H{"headers": []gin.H{{"name": "X-Feed", "value": "{{.feed.name}}"}}})
		w := performRequest(router, http.MethodPost, "/api/webhooks/preview", mustJSONBody(t, draft), webhookJSONHeader)
		if w.Code != http.StatusOK {
			t.Fatalf("preview: %d %s", w.Code, w.Body.String())
		}
		preview := decodeWebhookData[webhookPreview](t, w.Body.Bytes())
		if preview.Request == nil || preview.Item == nil || preview.Item.Title != `Say "hi"` {
			t.Fatalf("expected the newest article rendered, got %s", w.Body.String())
		}

		w = performRequest(router, http.MethodPost, "/api/webhooks", mustJSONBody(t, draft), webhookJSONHeader)
		if w.Code != http.StatusOK {
			t.Fatalf("create: %d %s", w.Code, w.Body.String())
		}
		items, _ := st.ListItems(store.ListItemsParams{FeedID: &feed.ID, Limit: 1})
		saved, _ := st.GetFeed(feed.ID)
		d.Dispatch(saved, items)
		if len(queue.sends) != 1 {
			t.Fatalf("expected one queued send, got %d", len(queue.sends))
		}
		sent := queue.sends[0].Request
		got := *preview.Request
		if got.Method != sent.Method || got.URL != sent.URL || got.Body != sent.Body || got.ContentType != sent.ContentType ||
			len(got.Headers) != 1 || len(sent.Headers) != 1 || got.Headers[0].Value != sent.Headers[0].Value {
			t.Fatalf("preview differs from send:\npreview %+v\nsent    %+v", got, sent)
		}
	})

	// A named secret is declared before its value is typed, so the body
	// that reads it is not an error. Only saving needs the value.
	t.Run("lists the values templates can read", func(t *testing.T) {
		draft := webhookDraft(gin.H{"secrets": gin.H{"token": "tok-values"}, "body": `{"t":"{{.secrets.token}}"}`})
		w := performRequest(router, http.MethodPost, "/api/webhooks/preview", mustJSONBody(t, draft), webhookJSONHeader)
		preview := decodeWebhookData[webhookPreview](t, w.Body.Bytes())
		got := map[string]string{}
		for _, v := range preview.Values {
			got[v.Key] = v.Value
		}
		if got[".item.title"] != `Say "hi"` || got[".feed.name"] != "Tech & Co" || got[".event"] != "new_item" ||
			got[".secrets.token"] != secretMask || strings.Contains(w.Body.String(), "tok-values") {
			t.Fatalf("unexpected values %v", got)
		}
	})

	t.Run("declared secret without a value", func(t *testing.T) {
		draft := webhookDraft(gin.H{
			"body":    `{"user":"{{.secrets.user}}"}`,
			"secrets": gin.H{"user": ""},
		})
		w := performRequest(router, http.MethodPost, "/api/webhooks/preview", mustJSONBody(t, draft), webhookJSONHeader)
		preview := decodeWebhookData[webhookPreview](t, w.Body.Bytes())
		if w.Code != http.StatusOK || len(preview.Errors) != 0 || preview.Request == nil {
			t.Fatalf("expected a clean preview, got %d %s", w.Code, w.Body.String())
		}
		w = performRequest(router, http.MethodPost, "/api/webhooks", mustJSONBody(t, draft), webhookJSONHeader)
		if w.Code != http.StatusBadRequest || !strings.Contains(w.Body.String(), `secret \"user\" needs a value`) {
			t.Fatalf("expected save refused for the empty secret, got %d %s", w.Code, w.Body.String())
		}
	})

	t.Run("reports each broken part", func(t *testing.T) {
		draft := webhookDraft(gin.H{
			"url":     "https://hooks.example.com/{{.feed.name",
			"headers": []gin.H{{"name": "X-Ok", "value": "fine"}, {"name": "X-Bad", "value": "{{if}}"}},
			"body":    "{{end}}",
		})
		w := performRequest(router, http.MethodPost, "/api/webhooks/preview", mustJSONBody(t, draft), webhookJSONHeader)
		if w.Code != http.StatusOK {
			t.Fatalf("preview: %d %s", w.Code, w.Body.String())
		}
		preview := decodeWebhookData[webhookPreview](t, w.Body.Bytes())
		if preview.Request != nil || len(preview.Errors) != 3 {
			t.Fatalf("expected three errors and no request, got %s", w.Body.String())
		}
		want := []webhookTemplateError{{Part: webhook.PartURL}, {Part: webhook.PartHeader, Header: "X-Bad"}, {Part: webhook.PartBody}}
		for i, e := range preview.Errors {
			if e.Part != want[i].Part || e.Header != want[i].Header || e.Message == "" {
				t.Fatalf("error %d: got %+v, want part %q header %q", i, e, want[i].Part, want[i].Header)
			}
		}
	})
}

func TestWebhookAnonymousMode(t *testing.T) {
	for _, allowPrivate := range []bool{false, true} {
		t.Run("allow private "+strconv.FormatBool(allowPrivate), func(t *testing.T) {
			h, st, _, _, _ := newWebhookTestHandler(t, allowPrivate)
			router := h.SetupRouter()
			hook, err := st.CreateWebhook(model.WebhookInput{
				Name: "Saved", Enabled: true, Method: "POST",
				URL: "https://hooks.example.com/", ScopeAll: true,
			})
			if err != nil {
				t.Fatalf("CreateWebhook: %v", err)
			}
			path := "/api/webhooks/" + strconv.FormatInt(hook.ID, 10)

			refused := http.StatusForbidden
			if allowPrivate {
				refused = 0
			}
			cases := []struct {
				method, path string
				body         any
				want         int // 0: anything but 403
			}{
				{http.MethodPost, "/api/webhooks", webhookDraft(nil), refused},
				{http.MethodPut, path, webhookDraft(nil), refused},
				{http.MethodPatch, path, gin.H{"enabled": true}, refused},
				{http.MethodPost, "/api/webhooks/test", webhookDraft(nil), refused},
				{http.MethodGet, "/api/webhooks", nil, http.StatusOK},
				{http.MethodGet, path, nil, http.StatusOK},
				{http.MethodPatch, path, gin.H{"enabled": false}, http.StatusOK},
				{http.MethodDelete, path, nil, http.StatusNoContent},
			}
			for _, tc := range cases {
				var body io.Reader
				if tc.body != nil {
					body = mustJSONBody(t, tc.body)
				}
				code := performRequest(router, tc.method, tc.path, body, webhookJSONHeader).Code
				if (tc.want == 0 && code == http.StatusForbidden) || (tc.want != 0 && code != tc.want) {
					t.Errorf("%s %s: got %d, want %d (0 = not 403)", tc.method, tc.path, code, tc.want)
				}
			}
		})
	}
}

func TestWebhookSecretsHidden(t *testing.T) {
	h, st, _, _, sender := newWebhookTestHandler(t, true)
	router := h.SetupRouter()
	secrets := []string{"hdr-secret-1", "tok-secret-2", "sig-secret-3"}
	assertNoSecrets := func(what, body string) {
		t.Helper()
		for _, s := range secrets {
			if strings.Contains(body, s) {
				t.Fatalf("%s leaks %q: %s", what, s, body)
			}
		}
	}

	w := performRequest(router, http.MethodPost, "/api/webhooks", mustJSONBody(t, webhookDraft(gin.H{
		"url":            "https://ntfy.example.com/{{.secrets.token}}",
		"headers":        []gin.H{{"name": "Authorization", "value": "Bearer hdr-secret-1"}, {"name": "X-Title", "value": "plain"}},
		"body":           `{"t":"{{.secrets.token}}"}`,
		"secrets":        gin.H{"token": "tok-secret-2"},
		"signing_secret": "sig-secret-3",
	})), webhookJSONHeader)
	if w.Code != http.StatusOK {
		t.Fatalf("create: %d %s", w.Code, w.Body.String())
	}
	assertNoSecrets("create", w.Body.String())
	view := decodeWebhookData[webhookView](t, w.Body.Bytes())
	if len(view.Headers) != 2 || !view.Headers[0].ValueSet || len(view.SecretsSet) != 1 ||
		view.SecretsSet[0] != "token" || !view.SigningSecretSet {
		t.Fatalf("expected set markers, got %s", w.Body.String())
	}
	path := "/api/webhooks/" + strconv.FormatInt(view.ID, 10)

	for _, p := range []string{"/api/webhooks", path} {
		w = performRequest(router, http.MethodGet, p, nil, nil)
		assertNoSecrets("GET "+p, w.Body.String())
	}

	// Preview and Test of the saved webhook, with every secret kept.
	kept := webhookDraft(gin.H{
		"id":      view.ID,
		"url":     "https://ntfy.example.com/{{.secrets.token}}",
		"headers": []gin.H{{"name": "Authorization", "value": nil}, {"name": "X-Title", "value": "new"}},
		"body":    `{"t":"{{.secrets.token}}"}`,
		"secrets": gin.H{"token": nil},
	})
	w = performRequest(router, http.MethodPost, "/api/webhooks/preview", mustJSONBody(t, kept), webhookJSONHeader)
	assertNoSecrets("preview", w.Body.String())
	preview := decodeWebhookData[webhookPreview](t, w.Body.Bytes())
	if preview.Request == nil || preview.Request.Headers[0].Value != secretMask || !strings.Contains(preview.Request.URL, secretMask) {
		t.Fatalf("expected masked preview, got %s", w.Body.String())
	}
	w = performRequest(router, http.MethodPost, "/api/webhooks/test", mustJSONBody(t, kept), webhookJSONHeader)
	if w.Code != http.StatusOK || len(sender.sends) != 1 {
		t.Fatalf("test: %d %s", w.Code, w.Body.String())
	}
	if s := sender.sends[0]; s.Request.Headers[0].Value != "Bearer hdr-secret-1" ||
		s.Request.URL != "https://ntfy.example.com/tok-secret-2" || s.SigningSecret != "sig-secret-3" {
		t.Fatalf("test send lacks the saved secrets: %+v", s)
	}

	delete(kept, "id")
	w = performRequest(router, http.MethodPut, path, mustJSONBody(t, kept), webhookJSONHeader)
	if w.Code != http.StatusOK {
		t.Fatalf("update keeping secrets: %d %s", w.Code, w.Body.String())
	}
	assertNoSecrets("update", w.Body.String())
	saved, _ := st.GetWebhook(view.ID)
	if saved.Headers[0].Value != "Bearer hdr-secret-1" || saved.Headers[1].Value != "new" ||
		saved.Secrets["token"] != "tok-secret-2" || saved.SigningSecret != "sig-secret-3" {
		t.Fatalf("expected kept secrets, got %+v", saved.WebhookInput)
	}

	w = performRequest(router, http.MethodPut, path, mustJSONBody(t, webhookDraft(gin.H{
		"headers": []gin.H{}, "secrets": gin.H{}, "signing_secret": "",
	})), webhookJSONHeader)
	if w.Code != http.StatusOK {
		t.Fatalf("update clearing secrets: %d %s", w.Code, w.Body.String())
	}
	saved, _ = st.GetWebhook(view.ID)
	if len(saved.Headers) != 0 || len(saved.Secrets) != 0 || saved.SigningSecret != "" {
		t.Fatalf("expected cleared secrets, got %+v", saved.WebhookInput)
	}
}
