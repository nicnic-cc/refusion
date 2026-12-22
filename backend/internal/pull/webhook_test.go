package pull

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/0x2E/fusion/internal/config"
	"github.com/0x2E/fusion/internal/model"
	"github.com/0x2E/fusion/internal/store"
)

type recordingDispatcher struct{ guids [][]string }

func (r *recordingDispatcher) Dispatch(_ *model.Feed, items []*model.Item) {
	guids := []string{}
	for _, it := range items {
		guids = append(guids, it.GUID)
	}
	r.guids = append(r.guids, guids)
}

// The first pull stores the feed's backlog and must send none of it. The
// next pull hands over only what it added.
func TestFirstPullSendsNothing(t *testing.T) {
	st, err := store.New(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	defer st.Close()

	var pulls atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		guids := []string{"old-1", "old-2"}
		if pulls.Add(1) > 1 {
			guids = append(guids, "new-1")
		}
		var items strings.Builder
		for _, g := range guids {
			fmt.Fprintf(&items, `<item><guid>%s</guid><title>%s</title><link>https://example.com/%s</link></item>`, g, g, g)
		}
		w.Header().Set("Content-Type", "application/rss+xml")
		fmt.Fprintf(w, `<?xml version="1.0"?><rss version="2.0"><channel><title>Demo</title>%s</channel></rss>`, items.String())
	}))
	defer server.Close()

	feed, err := st.CreateFeed(1, "Demo", server.URL, "", "", nil, "feed")
	if err != nil {
		t.Fatal(err)
	}
	p := New(st, &config.Config{PullInterval: 1800, PullTimeout: 5, PullConcurrency: 1, PullMaxBackoff: 604800, AllowPrivateFeeds: true})
	rec := &recordingDispatcher{}
	AttachDispatcher(p, rec)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	if err := p.RefreshFeed(ctx, feed.ID); err != nil {
		t.Fatal(err)
	}
	if len(rec.guids) != 0 {
		t.Fatalf("first pull dispatched %v, want nothing", rec.guids)
	}

	if err := p.RefreshFeed(ctx, feed.ID); err != nil {
		t.Fatal(err)
	}
	if len(rec.guids) != 1 || len(rec.guids[0]) != 1 || rec.guids[0][0] != "new-1" {
		t.Fatalf("second pull dispatched %v, want [[new-1]]", rec.guids)
	}
}
