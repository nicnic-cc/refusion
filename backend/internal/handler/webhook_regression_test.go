package handler

import (
	"net/http"
	"strings"
	"testing"

	"github.com/0x2E/fusion/internal/model"
	"github.com/0x2E/fusion/internal/store"
	"github.com/gin-gonic/gin"
)

func createSavedWebhook(t *testing.T, st *store.Store) int64 {
	t.Helper()
	hook, err := st.CreateWebhook(model.WebhookInput{
		Name: "Saved", Enabled: true, Method: "POST",
		URL: "https://hooks.example.com/", ContentType: "application/json",
		Body: "{}", ScopeAll: true, Secrets: map[string]string{"token": "invented-secret"},
	})
	if err != nil {
		t.Fatalf("CreateWebhook: %v", err)
	}
	return hook.ID
}

// A1: in anonymous mode without allowPrivate, a preview that names a saved
// webhook is refused like the test endpoint. One without an id reads nothing
// saved and stays allowed.
func TestA1PreviewAnonymousMode(t *testing.T) {
	t.Run("control: test endpoint is refused", func(t *testing.T) {
		h, _, _, _, _ := newWebhookTestHandler(t, false)
		w := performRequest(h.SetupRouter(), http.MethodPost, "/api/webhooks/test", mustJSONBody(t, webhookDraft(nil)), webhookJSONHeader)
		if w.Code != http.StatusForbidden {
			t.Fatalf("test endpoint: got %d, want 403", w.Code)
		}
	})

	t.Run("preview without id is allowed", func(t *testing.T) {
		h, _, _, _, _ := newWebhookTestHandler(t, false)
		w := performRequest(h.SetupRouter(), http.MethodPost, "/api/webhooks/preview", mustJSONBody(t, webhookDraft(nil)), webhookJSONHeader)
		if w.Code != http.StatusOK {
			t.Fatalf("preview: got %d %s, want 200", w.Code, w.Body.String())
		}
	})

	t.Run("preview of a saved webhook is refused", func(t *testing.T) {
		h, st, _, _, _ := newWebhookTestHandler(t, false)
		id := createSavedWebhook(t, st)
		w := performRequest(h.SetupRouter(), http.MethodPost, "/api/webhooks/preview", mustJSONBody(t, webhookDraft(gin.H{"id": id})), webhookJSONHeader)
		if w.Code != http.StatusForbidden {
			t.Fatalf("preview: got %d, want 403 like /api/webhooks/test", w.Code)
		}
	})
}

// A1: a preview must not return any part of a saved secret.
func TestA1PreviewSecretLeak(t *testing.T) {
	t.Run("control: whole secret stays masked", func(t *testing.T) {
		h, st, _, _, _ := newWebhookTestHandler(t, true)
		id := createSavedWebhook(t, st)
		w := performRequest(h.SetupRouter(), http.MethodPost, "/api/webhooks/preview", mustJSONBody(t, webhookDraft(gin.H{
			"id":      id,
			"body":    `{"t":"{{.secrets.token}}"}`,
			"secrets": gin.H{"token": nil},
		})), webhookJSONHeader)
		if w.Code != http.StatusOK {
			t.Fatalf("preview: %d %s", w.Code, w.Body.String())
		}
		if strings.Contains(w.Body.String(), "invented-secret") {
			t.Fatalf("preview leaks the secret: %s", w.Body.String())
		}
	})

	t.Run("truncated secret in anonymous mode", func(t *testing.T) {
		h, st, _, _, _ := newWebhookTestHandler(t, false)
		id := createSavedWebhook(t, st)
		w := performRequest(h.SetupRouter(), http.MethodPost, "/api/webhooks/preview", mustJSONBody(t, webhookDraft(gin.H{
			"id":      id,
			"body":    `{{truncate 8 .secrets.token}}`,
			"secrets": gin.H{"token": nil},
		})), webhookJSONHeader)
		if w.Code != http.StatusForbidden {
			t.Fatalf("preview: got %d, want 403", w.Code)
		}
		if strings.Contains(w.Body.String(), "invente") {
			t.Fatalf("preview leaks part of the secret: %s", w.Body.String())
		}
	})
}
