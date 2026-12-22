package webhook

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/0x2E/fusion/internal/model"
	"github.com/0x2E/fusion/internal/pkg/httpc"
)

const (
	sendTimeout = 10 * time.Second
	// queueSize bounds memory, since there is no per-pull cap on sends.
	queueSize        = 1000
	maxResponseBytes = 4 << 10
	maxResultChars   = 500
	// maxRetryAfter bounds how long one 429 may hold a webhook's queue.
	// Sends keep arriving meanwhile, and past queueSize they are dropped,
	// so a longer wait is treated as a failure instead.
	maxRetryAfter = 10 * time.Minute
)

// defaultRetryDelays are the waits before the second, third and fourth try.
var defaultRetryDelays = []time.Duration{5 * time.Second, 30 * time.Second, 2 * time.Minute}

// Send is one queued request. Requests are rendered when queued, so a later
// template edit does not change what is already waiting.
type Send struct {
	Request       Request
	SigningSecret string
	// dropped is closed once the dispatcher dropped the webhook. Enqueue
	// checks it under the sender's lock, so a pull's send that raced with
	// Reload cannot start a queue after Drop removed it.
	dropped <-chan struct{}
}

// ResultFunc receives the outcome of each send after its last try.
type ResultFunc func(webhookID int64, result model.WebhookResult)

// TestResult is what the editor's Test button shows.
type TestResult struct {
	StatusCode int    `json:"status_code"`
	DurationMs int64  `json:"duration_ms"`
	Response   string `json:"response"`
	Error      string `json:"error"`
}

// Sender delivers sends in the background: one queue and one worker per
// webhook, so a webhook sends one request at a time and webhooks run in
// parallel. Queues live in memory only, so pending retries are lost on
// restart.
type Sender struct {
	client   *http.Client
	onResult ResultFunc
	logger   *slog.Logger
	// delays is a field so tests can shorten the waits.
	delays []time.Duration

	mu     sync.Mutex
	queues map[int64]*queue
	wg     sync.WaitGroup
}

type queue struct {
	sends  chan Send
	ctx    context.Context
	cancel context.CancelFunc
}

// NewSender builds a sender. Unless allowPrivate is true, the dial-time
// guard from httpc refuses private and local addresses, whether typed
// directly or reached through DNS. onResult may be nil.
func NewSender(allowPrivate bool, onResult ResultFunc) (*Sender, error) {
	shared, err := httpc.NewClient(sendTimeout, "", allowPrivate)
	if err != nil {
		return nil, err
	}
	// The pooled client is shared with feed fetching, so only a copy may
	// change its redirect policy. A redirect could lead anywhere the owner
	// did not type, so it is never followed.
	client := *shared
	client.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}
	if onResult == nil {
		onResult = func(int64, model.WebhookResult) {}
	}
	return &Sender{
		client:   &client,
		onResult: onResult,
		logger:   slog.Default().With("module", "webhook"),
		delays:   defaultRetryDelays,
		queues:   make(map[int64]*queue),
	}, nil
}

// Enqueue adds a send to the webhook's queue, starting its worker if needed.
// It reports false when the queue is full and the send was dropped.
func (s *Sender) Enqueue(webhookID int64, send Send) bool {
	s.mu.Lock()
	defer s.mu.Unlock()

	select {
	case <-send.dropped:
		return false
	default:
	}

	q, ok := s.queues[webhookID]
	if !ok {
		ctx, cancel := context.WithCancel(context.Background())
		q = &queue{sends: make(chan Send, queueSize), ctx: ctx, cancel: cancel}
		s.queues[webhookID] = q
		s.wg.Add(1)
		go s.work(webhookID, q)
	}

	select {
	case q.sends <- send:
		return true
	default:
		s.logger.Warn("webhook queue full, send dropped", "webhook_id", webhookID, "host", hostOf(send.Request.URL))
		return false
	}
}

// Drop discards a webhook's waiting sends and stops its worker, for a
// webhook that was disabled or deleted. A send in flight is cancelled and
// reports no result.
func (s *Sender) Drop(webhookID int64) {
	s.mu.Lock()
	q, ok := s.queues[webhookID]
	delete(s.queues, webhookID)
	s.mu.Unlock()
	if ok {
		q.cancel()
	}
}

// Close drops every queue and waits for the workers to stop.
func (s *Sender) Close() {
	s.mu.Lock()
	for id, q := range s.queues {
		q.cancel()
		delete(s.queues, id)
	}
	s.mu.Unlock()
	s.wg.Wait()
}

func (s *Sender) work(webhookID int64, q *queue) {
	defer s.wg.Done()
	for {
		select {
		case <-q.ctx.Done():
			return
		case send := <-q.sends:
			result, ok := s.deliver(q.ctx, webhookID, send)
			if !ok {
				return
			}
			s.onResult(webhookID, result)
		}
	}
}

// deliver tries a send until it succeeds, fails for good, or runs out of
// retries. ok is false when ctx was cancelled, because then nobody wants
// the result.
func (s *Sender) deliver(ctx context.Context, webhookID int64, send Send) (model.WebhookResult, bool) {
	host := hostOf(send.Request.URL)
	s.logger.Debug("webhook send", "webhook_id", webhookID, "host", host, "method", send.Request.Method, "body", send.Request.Body)

	var res attemptResult
	for try := 0; ; try++ {
		res = s.attempt(ctx, send)
		if ctx.Err() != nil {
			return model.WebhookResult{}, false
		}
		if res.err == nil || !res.retryable || try >= len(s.delays) {
			break
		}
		wait := max(s.delays[try], res.retryAfter)
		s.logger.Debug("webhook send will retry", "webhook_id", webhookID, "host", host, "status", res.status, "wait", wait)
		select {
		case <-ctx.Done():
			return model.WebhookResult{}, false
		case <-time.After(wait):
		}
	}

	result := model.WebhookResult{
		StatusCode: res.status,
		At:         res.at.Unix(),
		DurationMs: res.duration.Milliseconds(),
	}
	if res.err != nil {
		result.Error = res.err.Error()
		s.logger.Warn("webhook send failed", "webhook_id", webhookID, "host", host, "status", res.status, "error", result.Error)
	}
	return result, true
}

// SendOnce is the editor's Test button: the same client and guard as
// queued sends, but a single try with no retries.
func (s *Sender) SendOnce(ctx context.Context, send Send) TestResult {
	res := s.attempt(ctx, send)
	out := TestResult{
		StatusCode: res.status,
		DurationMs: res.duration.Milliseconds(),
		Response:   res.response,
	}
	if res.err != nil {
		out.Error = res.err.Error()
	}
	return out
}

type attemptResult struct {
	status int
	// response is the start of the response body, at most maxResultChars.
	response   string
	err        error
	retryable  bool
	retryAfter time.Duration
	at         time.Time
	duration   time.Duration
}

func (s *Sender) attempt(ctx context.Context, send Send) attemptResult {
	start := time.Now()
	res := s.do(ctx, send)
	res.at = start
	res.duration = time.Since(start)
	if res.err != nil {
		res.err = errors.New(truncateChars(res.err.Error(), maxResultChars))
	}
	return res
}

func (s *Sender) do(ctx context.Context, send Send) attemptResult {
	r := send.Request
	req, err := http.NewRequestWithContext(ctx, r.Method, r.URL, strings.NewReader(r.Body))
	if err != nil {
		// A URL that fails to parse is quoted whole in the error, token
		// included.
		return attemptResult{err: fmt.Errorf("build request: %w", stripURL(err))}
	}
	httpc.SetDefaultHeaders(req)
	seen := make(map[string]bool, len(r.Headers))
	for _, h := range r.Headers {
		// An optional token renders as an empty value, as in
		// `{{with .secrets.token}}Bearer {{.}}{{end}}`. Sending it blank could
		// read as a failed login to some receivers, so it is left out.
		if strings.TrimSpace(h.Value) == "" {
			continue
		}
		// The first owner header of a name replaces a default such as
		// User-Agent, and later ones of the same name add to it.
		key := http.CanonicalHeaderKey(h.Name)
		if seen[key] {
			req.Header.Add(key, h.Value)
		} else {
			req.Header.Set(key, h.Value)
			seen[key] = true
		}
	}
	if r.ContentType != "" {
		req.Header.Set("Content-Type", r.ContentType)
	}
	if send.SigningSecret != "" {
		req.Header.Set(SignatureHeader, Sign(send.SigningSecret, r.Body))
	}

	resp, err := s.client.Do(req)
	if err != nil {
		return attemptResult{err: stripURL(err), retryable: true}
	}
	defer resp.Body.Close()

	raw, _ := io.ReadAll(io.LimitReader(resp.Body, maxResponseBytes))
	res := attemptResult{
		status:   resp.StatusCode,
		response: truncateChars(strings.ToValidUTF8(string(raw), ""), maxResultChars),
	}

	switch {
	case resp.StatusCode >= 200 && resp.StatusCode < 300:
		return res
	case resp.StatusCode >= 300 && resp.StatusCode < 400:
		res.err = fmt.Errorf("HTTP %d: redirects are not followed", resp.StatusCode)
		return res
	case resp.StatusCode == http.StatusTooManyRequests:
		res.retryAfter = parseRetryAfter(resp.Header.Get("Retry-After"), time.Now())
		if res.retryAfter > maxRetryAfter {
			res.err = fmt.Errorf("HTTP 429: Retry-After %v is over the %v limit", res.retryAfter.Round(time.Second), maxRetryAfter)
			return res
		}
		res.retryable = true
	case resp.StatusCode >= 500:
		res.retryable = true
	}
	res.err = statusError(resp.StatusCode, res.response)
	return res
}

func statusError(status int, response string) error {
	response = strings.TrimSpace(response)
	if response == "" {
		return fmt.Errorf("HTTP %d", status)
	}
	return fmt.Errorf("HTTP %d: %s", status, response)
}

// stripURL drops the URL from a client error: URLs can hold tokens (an
// ntfy topic, an Apprise key), and the error lands in logs and the store.
func stripURL(err error) error {
	var uerr *url.Error
	if errors.As(err, &uerr) {
		return uerr.Err
	}
	return err
}

// parseRetryAfter reads seconds or an HTTP date, like the feed puller's
// parser, but returns a wait instead of a deadline.
func parseRetryAfter(value string, now time.Time) time.Duration {
	value = strings.TrimSpace(value)
	if value == "" {
		return 0
	}
	if seconds, err := strconv.ParseInt(value, 10, 64); err == nil {
		if seconds <= 0 {
			return 0
		}
		// time.Duration wraps negative past about 292 years, which would
		// slip under maxRetryAfter.
		if seconds > math.MaxInt64/int64(time.Second) {
			return math.MaxInt64
		}
		return time.Duration(seconds) * time.Second
	}
	t, err := http.ParseTime(value)
	if err != nil {
		return 0
	}
	return max(t.Sub(now), 0)
}

// hostOf is what logs show of a target: the full URL may hold tokens.
func hostOf(rawURL string) string {
	u, err := url.Parse(rawURL)
	if err != nil {
		return ""
	}
	return u.Host
}

func truncateChars(s string, n int) string {
	r := []rune(s)
	if len(r) <= n {
		return s
	}
	return string(r[:n])
}
