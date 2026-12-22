package webhook

import (
	"errors"
	"log/slog"
	"sync"

	"github.com/0x2E/fusion/internal/filter"
	"github.com/0x2E/fusion/internal/model"
	"github.com/0x2E/fusion/internal/store"
)

// Queue is the part of Sender the dispatcher uses, so tests can record what
// would be sent without a receiver.
type Queue interface {
	Enqueue(webhookID int64, send Send) bool
	Drop(webhookID int64)
}

// StoreResults is the sender's ResultFunc that keeps each webhook's last
// result in the store.
func StoreResults(st *store.Store) ResultFunc {
	logger := slog.Default().With("module", "webhook")
	return func(webhookID int64, result model.WebhookResult) {
		err := st.RecordWebhookResult(webhookID, result)
		// The webhook was deleted while its send ran: nobody shows the result.
		if err != nil && !errors.Is(err, store.ErrNotFound) {
			logger.Error("failed to record webhook result", "webhook_id", webhookID, "error", err)
		}
	}
}

// Dispatcher turns a pull's new articles into queued sends. It keeps the
// enabled webhooks in memory, parsed once, so a pull costs no webhook query.
type Dispatcher struct {
	store     *store.Store
	queue     Queue
	publicURL string
	logger    *slog.Logger

	// reloadMu keeps two Reloads from installing their store reads out of
	// order. It is apart from mu so a Reload never waits for a pull.
	reloadMu sync.Mutex
	mu       sync.RWMutex
	webhooks []*activeWebhook
}

type activeWebhook struct {
	hook     *model.Webhook
	request  *Compiled
	matcher  *filter.Matcher // nil sends every article in scope
	feedIDs  map[int64]bool
	groupIDs map[int64]bool
	// dropped is closed when Reload no longer finds the webhook enabled, so
	// a Dispatch that took its list before stops sending to it.
	dropped chan struct{}
}

func (w *activeWebhook) isDropped() bool {
	select {
	case <-w.dropped:
		return true
	default:
		return false
	}
}

func (w *activeWebhook) covers(feed *model.Feed) bool {
	return w.hook.ScopeAll || w.feedIDs[feed.ID] || w.groupIDs[feed.GroupID]
}

// NewDispatcher loads the enabled webhooks. publicURL is config.PublicURL.
func NewDispatcher(st *store.Store, queue Queue, publicURL string) (*Dispatcher, error) {
	d := &Dispatcher{
		store:     st,
		queue:     queue,
		publicURL: publicURL,
		logger:    slog.Default().With("module", "webhook"),
	}
	if err := d.Reload(); err != nil {
		return nil, err
	}
	return d, nil
}

// Reload re-reads the enabled webhooks. Call it after any webhook is
// created, edited, enabled, disabled or deleted. A webhook that is no longer
// enabled has its waiting sends dropped.
func (d *Dispatcher) Reload() error {
	d.reloadMu.Lock()
	defer d.reloadMu.Unlock()

	hooks, err := d.store.ListEnabledWebhooks()
	if err != nil {
		return err
	}

	active := make([]*activeWebhook, 0, len(hooks))
	for _, h := range hooks {
		w, err := newActiveWebhook(h)
		if err != nil {
			// The API validates before saving, so this is a row edited by hand
			// or saved by an older version. Skipping it keeps the others going.
			d.logger.Warn("webhook skipped, invalid settings", "webhook_id", h.ID, "error", err)
			continue
		}
		active = append(active, w)
	}

	keep := make(map[int64]bool, len(hooks))
	for _, h := range hooks {
		keep[h.ID] = true
	}

	d.mu.Lock()
	previous := d.webhooks
	d.webhooks = active
	d.mu.Unlock()

	for _, w := range previous {
		if !keep[w.hook.ID] {
			// Closed before Drop, so an Enqueue that starts after Drop sees it.
			close(w.dropped)
			d.queue.Drop(w.hook.ID)
		}
	}
	return nil
}

func newActiveWebhook(h *model.Webhook) (*activeWebhook, error) {
	headers := make([]Header, 0, len(h.Headers))
	for _, hd := range h.Headers {
		headers = append(headers, Header{Name: hd.Name, Value: hd.Value})
	}
	compiled, err := Parse(Template{
		Method:      h.Method,
		URL:         h.URL,
		Headers:     headers,
		ContentType: h.ContentType,
		Body:        h.Body,
		Secrets:     SecretNames(h.Secrets),
	})
	if err != nil {
		return nil, err
	}

	w := &activeWebhook{
		hook:     h,
		request:  compiled,
		feedIDs:  map[int64]bool{},
		groupIDs: map[int64]bool{},
		dropped:  make(chan struct{}),
	}
	if h.Conditions != nil && len(h.Conditions.Conditions) > 0 {
		rule := *h.Conditions
		// Conditions pick what is sent, so they always act as Keep, whatever
		// action the stored rule carries.
		rule.Action = filter.ActionKeep
		if w.matcher, err = filter.Compile(rule); err != nil {
			return nil, err
		}
	}
	for _, sc := range h.Scopes {
		if sc.FeedID != nil {
			w.feedIDs[*sc.FeedID] = true
		}
		if sc.GroupID != nil {
			w.groupIDs[*sc.GroupID] = true
		}
	}
	return w, nil
}

// SecretNames lists the declared names Parse checks templates against.
// The dispatcher and the API both use it, so preview and send agree.
func SecretNames(secrets map[string]string) []string {
	names := make([]string, 0, len(secrets))
	for name := range secrets {
		names = append(names, name)
	}
	return names
}

// NewFeed and NewItem build the render input from stored rows. The
// dispatcher and the API preview both use them, so the preview shows what a
// send would carry.
func NewFeed(feed *model.Feed, group string) Feed {
	return Feed{ID: feed.ID, Name: feed.Name, Link: feed.Link, Group: group}
}

func NewItem(it *model.Item) Item {
	return Item{
		ID:      it.ID,
		Title:   it.Title,
		Link:    it.Link,
		Excerpt: store.WebhookExcerpt(it.Content),
		PubDate: it.PubDate,
	}
}

// Dispatch queues one send per article for each enabled webhook that covers
// the feed. Articles any filter hides are never sent.
func (d *Dispatcher) Dispatch(feed *model.Feed, items []*model.Item) {
	d.mu.RLock()
	var hooks []*activeWebhook
	for _, w := range d.webhooks {
		if w.covers(feed) {
			hooks = append(hooks, w)
		}
	}
	d.mu.RUnlock()
	if len(hooks) == 0 {
		return
	}

	in := Input{
		Feed:      NewFeed(feed, d.groupName(feed.GroupID)),
		PublicURL: d.publicURL,
	}
	for _, it := range items {
		if it.Filtered || it.FilteredGroup || it.FilteredGlobal {
			continue
		}
		in.Item = NewItem(it)
		for _, w := range hooks {
			if w.isDropped() {
				continue
			}
			if w.matcher != nil && w.matcher.Hidden(store.NewFilterItem(w.matcher, it.Title, it.Link, it.Content)) {
				continue
			}
			in.Secrets = w.hook.Secrets
			req, err := w.request.Render(in)
			if err != nil {
				d.logger.Warn("webhook render failed", "webhook_id", w.hook.ID, "item_id", it.ID, "error", err)
				continue
			}
			d.queue.Enqueue(w.hook.ID, Send{Request: req, SigningSecret: w.hook.SigningSecret, dropped: w.dropped})
		}
	}
}

// groupName feeds .feed.group. A failed lookup only empties that value,
// so it does not stop the send.
func (d *Dispatcher) groupName(groupID int64) string {
	g, err := d.store.GetGroup(groupID)
	if err != nil {
		d.logger.Warn("webhook folder lookup failed", "group_id", groupID, "error", err)
		return ""
	}
	return g.Name
}
