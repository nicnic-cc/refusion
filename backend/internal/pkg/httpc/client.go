package httpc

import (
	"context"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"syscall"
	"time"
)

type clientPool struct {
	mu      sync.RWMutex
	clients map[string]*http.Client
}

var defaultClientPool = &clientPool{clients: make(map[string]*http.Client)}

// NewClient creates HTTP client with specified timeout and optional proxy.
// Clients are reused by (timeout, proxy, allowPrivate) to keep connections warm.
func NewClient(timeout time.Duration, proxyURL string, allowPrivate bool) (*http.Client, error) {
	key := proxyURL + "|" + strconv.FormatInt(timeout.Milliseconds(), 10) + "|" + strconv.FormatBool(allowPrivate)

	defaultClientPool.mu.RLock()
	if client, ok := defaultClientPool.clients[key]; ok {
		defaultClientPool.mu.RUnlock()
		return client, nil
	}
	defaultClientPool.mu.RUnlock()

	transport := &http.Transport{
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          128,
		MaxIdleConnsPerHost:   16,
		IdleConnTimeout:       90 * time.Second,
		TLSHandshakeTimeout:   10 * time.Second,
		ResponseHeaderTimeout: timeout,
	}
	dialer := &net.Dialer{Timeout: 10 * time.Second, KeepAlive: 30 * time.Second}
	// A configured proxy is admin-trusted, and net/http dials the proxy address, so skip it.
	if proxyURL == "" {
		// ControlContext sees the resolved ip:port the dialer is about to
		// connect to, so DNS cannot change between validation and connection.
		dialer.ControlContext = func(_ context.Context, _, address string, _ syscall.RawConn) error {
			return validateDialAddress(address, allowPrivate)
		}
	}
	transport.DialContext = dialer.DialContext

	if proxyURL != "" {
		proxy, err := url.Parse(proxyURL)
		if err != nil {
			return nil, err
		}
		transport.Proxy = http.ProxyURL(proxy)
	}

	client := &http.Client{
		Timeout:       timeout,
		Transport:     &limitedBodyTransport{base: transport, limit: MaxResponseBodyBytes},
		CheckRedirect: redirectValidator(allowPrivate),
	}

	defaultClientPool.mu.Lock()
	if existing, ok := defaultClientPool.clients[key]; ok {
		defaultClientPool.mu.Unlock()
		transport.CloseIdleConnections()
		return existing, nil
	}
	defaultClientPool.clients[key] = client
	defaultClientPool.mu.Unlock()

	return client, nil
}

const maxRedirects = 10

func redirectValidator(allowPrivate bool) func(req *http.Request, via []*http.Request) error {
	return func(req *http.Request, via []*http.Request) error {
		// Replaces net/http's default cap, so it has to be re-applied here.
		if len(via) >= maxRedirects {
			return fmt.Errorf("stopped after %d redirects", maxRedirects)
		}
		if req == nil || req.URL == nil {
			return nil
		}

		return ValidateRequestURL(req.Context(), req.URL.String(), allowPrivate)
	}
}

// SetDefaultHeaders adds default headers required for feed fetching.
func SetDefaultHeaders(req *http.Request) {
	req.Header.Set("User-Agent", "fusion/1.0")
}

// Count decoded bytes because compressed size does not bound memory use.
const MaxResponseBodyBytes int64 = 16 << 20

var ErrResponseTooLarge = fmt.Errorf("response body exceeds %d MiB limit", MaxResponseBodyBytes>>20)

// Wrap the transport so third-party readers also get the cap.
type limitedBodyTransport struct {
	base  *http.Transport
	limit int64
}

// Unwrap returns the underlying transport, letting tests reroute its dialer.
func (t *limitedBodyTransport) Unwrap() http.RoundTripper {
	return t.base
}

func (t *limitedBodyTransport) CloseIdleConnections() {
	t.base.CloseIdleConnections()
}

func (t *limitedBodyTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	resp, err := t.base.RoundTrip(req)
	if err != nil {
		return nil, err
	}
	if resp.Body != http.NoBody && resp.ContentLength > t.limit {
		resp.Body.Close()
		return nil, ErrResponseTooLarge
	}
	resp.Body = &limitedBody{rc: resp.Body, remaining: t.limit}
	return resp, nil
}

// limitedBody fails with ErrResponseTooLarge instead of silently truncating,
// so callers report a clear error rather than a confusing parse failure.
type limitedBody struct {
	rc        io.ReadCloser
	remaining int64
	err       error
}

func (b *limitedBody) Read(p []byte) (int, error) {
	if b.err != nil {
		return 0, b.err
	}
	if len(p) == 0 {
		return 0, nil
	}
	// Read one byte past the limit so a body of exactly the limit still ends
	// with io.EOF rather than an error.
	if int64(len(p))-1 > b.remaining {
		p = p[:b.remaining+1]
	}
	n, err := b.rc.Read(p)
	if int64(n) <= b.remaining {
		b.remaining -= int64(n)
		b.err = err
		return n, err
	}
	n = int(b.remaining)
	b.remaining = 0
	b.err = ErrResponseTooLarge
	return n, b.err
}

func (b *limitedBody) Close() error {
	return b.rc.Close()
}
