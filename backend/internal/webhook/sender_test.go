package webhook

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/0x2E/fusion/internal/model"
)

func newTestSender(t *testing.T, allowPrivate bool) (*Sender, chan model.WebhookResult) {
	t.Helper()
	results := make(chan model.WebhookResult, 10)
	s, err := NewSender(allowPrivate, func(_ int64, r model.WebhookResult) { results <- r })
	if err != nil {
		t.Fatalf("NewSender: %v", err)
	}
	s.delays = []time.Duration{time.Millisecond, time.Millisecond, time.Millisecond}
	t.Cleanup(s.Close)
	return s, results
}

func waitResult(t *testing.T, results chan model.WebhookResult) model.WebhookResult {
	t.Helper()
	select {
	case r := <-results:
		return r
	case <-time.After(10 * time.Second):
		t.Fatal("no result reported")
		return model.WebhookResult{}
	}
}

func postSend(url, body string) Send {
	return Send{Request: Request{Method: http.MethodPost, URL: url, ContentType: "application/json", Body: body}}
}

func TestSenderRetries(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		if hits.Add(1) <= 2 {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
	}))
	defer srv.Close()

	s, results := newTestSender(t, true)
	s.Enqueue(1, postSend(srv.URL, `{}`))

	r := waitResult(t, results)
	if r.StatusCode != http.StatusOK || r.Error != "" {
		t.Fatalf("result = %+v, want 200 with no error", r)
	}
	if got := hits.Load(); got != 3 {
		t.Fatalf("hits = %d, want 3", got)
	}
}

func TestSenderResponses(t *testing.T) {
	t.Run("429 waits for Retry-After", func(t *testing.T) {
		var mu sync.Mutex
		var times []time.Time
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			mu.Lock()
			times = append(times, time.Now())
			first := len(times) == 1
			mu.Unlock()
			if first {
				w.Header().Set("Retry-After", "1")
				w.WriteHeader(http.StatusTooManyRequests)
				return
			}
			w.WriteHeader(http.StatusOK)
		}))
		defer srv.Close()

		s, results := newTestSender(t, true)
		s.Enqueue(1, postSend(srv.URL, `{}`))

		if r := waitResult(t, results); r.StatusCode != http.StatusOK {
			t.Fatalf("result = %+v, want 200", r)
		}
		mu.Lock()
		defer mu.Unlock()
		if len(times) != 2 {
			t.Fatalf("hits = %d, want 2", len(times))
		}
		if gap := times[1].Sub(times[0]); gap < time.Second {
			t.Fatalf("second try after %v, want at least 1s", gap)
		}
	})

	t.Run("429 with Retry-After over the limit fails at once", func(t *testing.T) {
		var hits atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			hits.Add(1)
			w.Header().Set("Retry-After", "86400")
			w.WriteHeader(http.StatusTooManyRequests)
		}))
		defer srv.Close()

		s, results := newTestSender(t, true)
		s.Enqueue(1, postSend(srv.URL, `{}`))

		r := waitResult(t, results)
		if r.StatusCode != http.StatusTooManyRequests || r.Error == "" {
			t.Fatalf("result = %+v, want a 429 failure", r)
		}
		if got := hits.Load(); got != 1 {
			t.Fatalf("hits = %d, want 1 (not retried)", got)
		}
	})

	t.Run("3xx is a failure and not followed", func(t *testing.T) {
		var targetHits, redirectHits atomic.Int32
		target := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
			targetHits.Add(1)
		}))
		defer target.Close()
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			redirectHits.Add(1)
			http.Redirect(w, r, target.URL, http.StatusFound)
		}))
		defer srv.Close()

		s, results := newTestSender(t, true)
		s.Enqueue(1, postSend(srv.URL, `{}`))

		r := waitResult(t, results)
		if r.StatusCode != http.StatusFound || r.Error == "" {
			t.Fatalf("result = %+v, want a 302 failure", r)
		}
		if got := redirectHits.Load(); got != 1 {
			t.Fatalf("redirecting server hits = %d, want 1 (3xx is not retried)", got)
		}
		if got := targetHits.Load(); got != 0 {
			t.Fatalf("redirect target hits = %d, want 0", got)
		}
	})
}

func TestPrivateTargets(t *testing.T) {
	var hits atomic.Int32
	srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
		hits.Add(1)
	}))
	defer srv.Close()
	port := srv.Listener.Addr().(*net.TCPAddr).Port

	s, results := newTestSender(t, false)
	for _, target := range []string{
		fmt.Sprintf("http://127.0.0.1:%d/hook", port),
		// Resolved through the system resolver, so the dial guard is what
		// refuses it.
		fmt.Sprintf("http://localhost:%d/hook", port),
	} {
		s.Enqueue(1, postSend(target, `{}`))
		if r := waitResult(t, results); r.StatusCode != 0 || r.Error == "" {
			t.Fatalf("%s: result = %+v, want a network failure", target, r)
		}
		if res := s.SendOnce(t.Context(), postSend(target, `{}`)); res.Error == "" {
			t.Fatalf("%s: test send = %+v, want a failure", target, res)
		}
	}
	if got := hits.Load(); got != 0 {
		t.Fatalf("private target reached %d times", got)
	}
}

func TestSignature(t *testing.T) {
	const secret = "invented-secret"
	type received struct {
		body, signature string
	}
	got := make(chan received, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		got <- received{string(body), r.Header.Get(SignatureHeader)}
	}))
	defer srv.Close()

	s, results := newTestSender(t, true)
	send := postSend(srv.URL, `{"title":"Ünïcode \"quoted\" title"}`)
	send.SigningSecret = secret
	s.Enqueue(1, send)
	waitResult(t, results)

	rec := <-got
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(rec.body))
	want := "sha256=" + hex.EncodeToString(mac.Sum(nil))
	if rec.signature != want {
		t.Fatalf("signature = %q, want %q for body %q", rec.signature, want, rec.body)
	}
}

func TestSenderSkipsEmptyHeaders(t *testing.T) {
	got := make(chan http.Header, 1)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got <- r.Header.Clone()
	}))
	defer srv.Close()

	s, results := newTestSender(t, true)
	send := postSend(srv.URL, `{}`)
	send.Request.Headers = []Header{{Name: "Authorization", Value: ""}, {Name: "X-Tag", Value: "news"}}
	s.Enqueue(1, send)
	waitResult(t, results)

	h := <-got
	if _, ok := h["Authorization"]; ok {
		t.Errorf("empty Authorization header was sent")
	}
	if h.Get("X-Tag") != "news" {
		t.Errorf("X-Tag = %q, want news", h.Get("X-Tag"))
	}
}
