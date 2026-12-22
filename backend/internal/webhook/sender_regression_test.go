package webhook

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/0x2E/fusion/internal/model"
)

// S1: an unparseable URL must not leak the URL (or its token) in the error.
func TestS1URLErrorHidesURL(t *testing.T) {
	const target = "https://example.com/a%zz?token=invented-secret"

	t.Run("control: a valid target succeeds", func(t *testing.T) {
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusOK)
		}))
		defer srv.Close()

		s, _ := newTestSender(t, true)
		if res := s.SendOnce(t.Context(), postSend(srv.URL, `{}`)); res.StatusCode != http.StatusOK || res.Error != "" {
			t.Fatalf("SendOnce = %+v, want 200 with no error", res)
		}
	})

	t.Run("SendOnce", func(t *testing.T) {
		s, _ := newTestSender(t, true)
		res := s.SendOnce(t.Context(), postSend(target, `{}`))
		if res.Error == "" {
			t.Fatal("SendOnce returned no error for an unparseable URL")
		}
		for _, leak := range []string{"invented-secret", "example.com/a"} {
			if strings.Contains(res.Error, leak) {
				t.Errorf("SendOnce error = %q, must not contain %q", res.Error, leak)
			}
		}
	})

	t.Run("queued send", func(t *testing.T) {
		s, results := newTestSender(t, true)
		s.Enqueue(1, postSend(target, `{}`))
		r := waitResult(t, results)
		if r.Error == "" {
			t.Fatal("queued send reported no error for an unparseable URL")
		}
		for _, leak := range []string{"invented-secret", "example.com/a"} {
			if strings.Contains(r.Error, leak) {
				t.Errorf("result error = %q, must not contain %q", r.Error, leak)
			}
		}
	})
}

// S2: a Retry-After too large for time.Duration must still fail at once.
func TestS2HugeRetryAfter(t *testing.T) {
	t.Run("control: over the limit fails at once", func(t *testing.T) {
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
		if got := hits.Load(); got != 1 {
			t.Errorf("hits = %d, want 1", got)
		}
		if !strings.Contains(r.Error, "limit") {
			t.Errorf("error = %q, want it to mention the limit", r.Error)
		}
	})

	t.Run("overflowing Retry-After", func(t *testing.T) {
		var hits atomic.Int32
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			hits.Add(1)
			w.Header().Set("Retry-After", "10000000000")
			w.WriteHeader(http.StatusTooManyRequests)
		}))
		defer srv.Close()

		s, results := newTestSender(t, true)
		s.Enqueue(1, postSend(srv.URL, `{}`))
		r := waitResult(t, results)
		if got := hits.Load(); got != 1 {
			t.Errorf("hits = %d, want 1 (not retried)", got)
		}
		if !strings.Contains(r.Error, "limit") {
			t.Errorf("error = %q, want it to mention the limit", r.Error)
		}
	})
}

// blockingQueue records Enqueue/Drop order and blocks the first Enqueue.
type blockingQueue struct {
	mu      sync.Mutex
	events  []string
	once    sync.Once
	entered chan struct{}
	release chan struct{}
}

func (q *blockingQueue) Enqueue(id int64, _ Send) bool {
	q.mu.Lock()
	q.events = append(q.events, fmt.Sprintf("enqueue %d", id))
	q.mu.Unlock()
	q.once.Do(func() {
		close(q.entered)
		<-q.release
	})
	return true
}

func (q *blockingQueue) Drop(id int64) {
	q.mu.Lock()
	defer q.mu.Unlock()
	q.events = append(q.events, fmt.Sprintf("drop %d", id))
}

// blockingSender wraps the real Sender and blocks its first Enqueue.
type blockingSender struct {
	*Sender
	once    sync.Once
	entered chan struct{}
	release chan struct{}
}

func (b *blockingSender) Enqueue(id int64, send Send) bool {
	b.once.Do(func() {
		close(b.entered)
		<-b.release
	})
	return b.Sender.Enqueue(id, send)
}

// D1: a Dispatch in flight must not enqueue for a webhook Reload has dropped.
func TestD1DispatchAfterReload(t *testing.T) {
	hookInput := model.WebhookInput{
		Name: "test", Enabled: true, Method: "POST",
		URL: "https://hooks.example.com/", ContentType: "text/plain",
		Body: "{{.item.title}}", ScopeAll: true,
	}
	items := []*model.Item{item(1, "first"), item(2, "second")}

	t.Run("queue stub", func(t *testing.T) {
		f := newDispatchFixture(t)
		w, err := f.st.CreateWebhook(hookInput)
		if err != nil {
			t.Fatal(err)
		}
		q := &blockingQueue{entered: make(chan struct{}), release: make(chan struct{})}
		d, err := NewDispatcher(f.st, q, "")
		if err != nil {
			t.Fatal(err)
		}

		done := make(chan struct{})
		go func() {
			defer close(done)
			d.Dispatch(f.inFolder, items)
		}()
		<-q.entered
		if _, err := f.st.SetWebhookEnabled(w.ID, false); err != nil {
			t.Fatal(err)
		}
		if err := d.Reload(); err != nil {
			t.Fatal(err)
		}
		close(q.release)
		<-done

		q.mu.Lock()
		defer q.mu.Unlock()
		dropEvent := fmt.Sprintf("drop %d", w.ID)
		enqueueEvent := fmt.Sprintf("enqueue %d", w.ID)
		dropped := false
		for _, ev := range q.events {
			if ev == dropEvent {
				dropped = true
				continue
			}
			if dropped && ev == enqueueEvent {
				t.Errorf("events = %v, want no %q after %q", q.events, enqueueEvent, dropEvent)
			}
		}
		if !dropped {
			t.Fatalf("events = %v, want a %q", q.events, dropEvent)
		}
	})

	t.Run("real sender", func(t *testing.T) {
		f := newDispatchFixture(t)
		hits := make(chan struct{}, 4)
		srv := httptest.NewServer(http.HandlerFunc(func(http.ResponseWriter, *http.Request) {
			hits <- struct{}{}
		}))
		defer srv.Close()

		s, _ := newTestSender(t, true)
		in := hookInput
		in.URL = srv.URL
		w, err := f.st.CreateWebhook(in)
		if err != nil {
			t.Fatal(err)
		}
		q := &blockingSender{Sender: s, entered: make(chan struct{}), release: make(chan struct{})}
		d, err := NewDispatcher(f.st, q, "")
		if err != nil {
			t.Fatal(err)
		}

		done := make(chan struct{})
		go func() {
			defer close(done)
			d.Dispatch(f.inFolder, items)
		}()
		<-q.entered
		if _, err := f.st.SetWebhookEnabled(w.ID, false); err != nil {
			t.Fatal(err)
		}
		if err := d.Reload(); err != nil {
			t.Fatal(err)
		}
		close(q.release)
		<-done

		s.mu.Lock()
		_, queued := s.queues[w.ID]
		s.mu.Unlock()
		if queued {
			t.Errorf("s.queues has an entry for the dropped webhook %d", w.ID)
		}
		select {
		case <-hits:
			t.Errorf("disabled webhook was delivered")
		case <-time.After(200 * time.Millisecond):
		}
	})
}
