package pull

import (
	"sync"

	"github.com/0x2E/fusion/internal/model"
	"github.com/0x2E/fusion/internal/store"
)

// Dispatcher receives the articles a pull added, filtered ones included.
// webhook.Dispatcher implements it.
type Dispatcher interface {
	Dispatch(feed *model.Feed, items []*model.Item)
}

// dispatchState lives outside Puller so upstream's puller.go keeps only the
// one changed call.
type dispatchState struct {
	dispatcher Dispatcher
	// mu spans read-max, insert and load, so two pulls of the same feed
	// (manual refresh during a scheduled one) cannot both claim the same
	// new items. SQLite serialises the writes anyway, so little is lost.
	mu sync.Mutex
}

var dispatchers sync.Map // *Puller -> *dispatchState

// AttachDispatcher makes p hand each pull's new articles to d.
func AttachDispatcher(p *Puller, d Dispatcher) {
	dispatchers.Store(p, &dispatchState{dispatcher: d})
}

// createItems stores the pulled items like BatchCreateItemsIgnore and hands
// the new ones to the attached dispatcher. A feed with no stored items is on
// its first pull, and sends nothing: a new feed or an OPML import would
// otherwise flood the receivers with old articles.
func (p *Puller) createItems(feed *model.Feed, inputs []store.BatchCreateItemInput) (int, error) {
	v, ok := dispatchers.Load(p)
	if !ok {
		return p.store.BatchCreateItemsIgnore(feed.ID, inputs)
	}
	state := v.(*dispatchState)
	state.mu.Lock()
	defer state.mu.Unlock()

	maxID, hadItems, err := p.store.MaxFeedItemID(feed.ID)
	if err != nil {
		p.logger.Error("failed to read newest item before insert, webhooks skipped", "feed_id", feed.ID, "error", err)
		return p.store.BatchCreateItemsIgnore(feed.ID, inputs)
	}

	newCount, err := p.store.BatchCreateItemsIgnore(feed.ID, inputs)
	// newCount leaves out filtered items, which are never sent, so 0 means
	// there is nothing to load.
	if err != nil || !hadItems || newCount == 0 {
		return newCount, err
	}

	items, err := p.store.ListFeedItemsAfter(feed.ID, maxID)
	if err != nil {
		p.logger.Error("failed to load new items for webhooks", "feed_id", feed.ID, "error", err)
		return newCount, nil
	}
	state.dispatcher.Dispatch(feed, items)
	return newCount, nil
}
