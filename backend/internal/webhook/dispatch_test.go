package webhook

import (
	"path/filepath"
	"sort"
	"testing"

	"github.com/0x2E/fusion/internal/filter"
	"github.com/0x2E/fusion/internal/model"
	"github.com/0x2E/fusion/internal/store"
)

type recordingQueue struct {
	sends   map[int64][]Send
	dropped []int64
}

func (q *recordingQueue) Enqueue(id int64, s Send) bool {
	q.sends[id] = append(q.sends[id], s)
	return true
}

func (q *recordingQueue) Drop(id int64) { q.dropped = append(q.dropped, id) }

// titles lists what one webhook would send, as the bodies carry the title.
func (q *recordingQueue) titles(id int64) []string {
	out := []string{}
	for _, s := range q.sends[id] {
		out = append(out, s.Request.Body)
	}
	sort.Strings(out)
	return out
}

type dispatchFixture struct {
	st          *store.Store
	folder      *model.Group
	inFolder    *model.Feed
	outOfFolder *model.Feed
}

func newDispatchFixture(t *testing.T) dispatchFixture {
	t.Helper()
	st, err := store.New(filepath.Join(t.TempDir(), "test.db"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	folder, err := st.CreateGroup("News")
	if err != nil {
		t.Fatal(err)
	}
	inFolder, err := st.CreateFeed(folder.ID, "Inside", "https://inside.example.com/feed", "", "", nil, "feed")
	if err != nil {
		t.Fatal(err)
	}
	outOfFolder, err := st.CreateFeed(1, "Outside", "https://outside.example.com/feed", "", "", nil, "feed")
	if err != nil {
		t.Fatal(err)
	}
	return dispatchFixture{st: st, folder: folder, inFolder: inFolder, outOfFolder: outOfFolder}
}

func (f dispatchFixture) webhook(t *testing.T, in model.WebhookInput) *model.Webhook {
	t.Helper()
	in.Name, in.Enabled = "test", true
	in.Method, in.URL, in.ContentType, in.Body = "POST", "https://hooks.example.com/", "text/plain", "{{.item.title}}"
	w, err := f.st.CreateWebhook(in)
	if err != nil {
		t.Fatal(err)
	}
	return w
}

func (f dispatchFixture) dispatcher(t *testing.T) (*Dispatcher, *recordingQueue) {
	t.Helper()
	q := &recordingQueue{sends: map[int64][]Send{}}
	d, err := NewDispatcher(f.st, q, "")
	if err != nil {
		t.Fatal(err)
	}
	return d, q
}

func item(id int64, title string) *model.Item {
	return &model.Item{ID: id, Title: title, Link: "https://inside.example.com/" + title}
}

func TestDispatchScope(t *testing.T) {
	f := newDispatchFixture(t)
	cases := []struct {
		name string
		in   model.WebhookInput
	}{
		{"folder", model.WebhookInput{Scopes: []model.WebhookScope{{GroupID: &f.folder.ID}}}},
		{"feed", model.WebhookInput{Scopes: []model.WebhookScope{{FeedID: &f.inFolder.ID}}}},
		{"all feeds", model.WebhookInput{ScopeAll: true}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			w := f.webhook(t, tc.in)
			defer f.st.DeleteWebhook(w.ID)
			d, q := f.dispatcher(t)

			d.Dispatch(f.inFolder, []*model.Item{item(1, "hello")})

			if got := q.titles(w.ID); len(got) != 1 || got[0] != "hello" {
				t.Errorf("sends = %q, want exactly [hello]", got)
			}
		})
	}
}

func TestDispatchSkips(t *testing.T) {
	f := newDispatchFixture(t)
	w := f.webhook(t, model.WebhookInput{Scopes: []model.WebhookScope{{GroupID: &f.folder.ID}}})
	d, q := f.dispatcher(t)

	feedHidden := item(1, "feed-hidden")
	feedHidden.Filtered = true
	folderHidden := item(2, "folder-hidden")
	folderHidden.Filtered, folderHidden.FilteredGroup = true, true
	globalHidden := item(3, "global-hidden")
	globalHidden.Filtered, globalHidden.FilteredGlobal = true, true
	d.Dispatch(f.inFolder, []*model.Item{feedHidden, folderHidden, globalHidden, item(4, "shown")})
	d.Dispatch(f.outOfFolder, []*model.Item{item(5, "out-of-scope")})

	if got := q.titles(w.ID); len(got) != 1 || got[0] != "shown" {
		t.Errorf("sends = %q, want only [shown]", got)
	}

	// A disabled webhook must lose its waiting sends and get no new ones.
	if _, err := f.st.SetWebhookEnabled(w.ID, false); err != nil {
		t.Fatal(err)
	}
	if err := d.Reload(); err != nil {
		t.Fatal(err)
	}
	if len(q.dropped) != 1 || q.dropped[0] != w.ID {
		t.Errorf("dropped = %v, want [%d]", q.dropped, w.ID)
	}
	d.Dispatch(f.inFolder, []*model.Item{item(6, "after-disable")})
	if got := q.titles(w.ID); len(got) != 1 {
		t.Errorf("sends after disable = %q, want none added", got)
	}
}

func TestDispatchConditions(t *testing.T) {
	f := newDispatchFixture(t)
	w := f.webhook(t, model.WebhookInput{
		ScopeAll: true,
		Conditions: &filter.Rule{
			Action: filter.ActionKeep, Join: filter.JoinAnd,
			Conditions: []filter.Condition{{Trigger: filter.TriggerTitle, Operator: filter.OpContains, Value: "release"}},
		},
	})
	d, q := f.dispatcher(t)

	d.Dispatch(f.inFolder, []*model.Item{item(1, "New release 2.0"), item(2, "Weekly notes")})

	if got := q.titles(w.ID); len(got) != 1 || got[0] != "New release 2.0" {
		t.Errorf("sends = %q, want only the matching article", got)
	}
}
