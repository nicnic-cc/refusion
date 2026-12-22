package store

import (
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"time"

	"github.com/0x2E/fusion/internal/filter"
	"github.com/0x2E/fusion/internal/model"
)

const webhookSelect = `
	SELECT id, name, enabled, method, url, content_type, headers, body,
	       secrets, signing_secret, conditions, scope_all,
	       last_status, last_error, last_at, last_duration_ms, created_at, updated_at
	FROM webhooks
`

func scanWebhook(row rowScanner) (*model.Webhook, error) {
	w := &model.Webhook{}
	var enabled, scopeAll int
	var headers, secrets string
	var conditions, lastError sql.NullString
	var lastStatus, lastAt, lastDuration sql.NullInt64
	if err := row.Scan(&w.ID, &w.Name, &enabled, &w.Method, &w.URL, &w.ContentType,
		&headers, &w.Body, &secrets, &w.SigningSecret, &conditions, &scopeAll,
		&lastStatus, &lastError, &lastAt, &lastDuration, &w.CreatedAt, &w.UpdatedAt); err != nil {
		return nil, err
	}
	w.Enabled = intToBool(enabled)
	w.ScopeAll = intToBool(scopeAll)
	if err := json.Unmarshal([]byte(headers), &w.Headers); err != nil {
		return nil, fmt.Errorf("decode webhook headers: %w", err)
	}
	if err := json.Unmarshal([]byte(secrets), &w.Secrets); err != nil {
		return nil, fmt.Errorf("decode webhook secrets: %w", err)
	}
	if conditions.Valid {
		w.Conditions = &filter.Rule{}
		if err := json.Unmarshal([]byte(conditions.String), w.Conditions); err != nil {
			return nil, fmt.Errorf("decode webhook conditions: %w", err)
		}
	}
	if lastAt.Valid {
		w.LastResult = &model.WebhookResult{
			StatusCode: int(lastStatus.Int64),
			Error:      lastError.String,
			At:         lastAt.Int64,
			DurationMs: lastDuration.Int64,
		}
	}
	normalizeWebhook(&w.WebhookInput)
	return w, nil
}

// normalizeWebhook makes empty lists and maps serialize as [] and {}, not null.
func normalizeWebhook(in *model.WebhookInput) {
	if in.Headers == nil {
		in.Headers = []model.WebhookHeader{}
	}
	if in.Secrets == nil {
		in.Secrets = map[string]string{}
	}
	if in.Scopes == nil {
		in.Scopes = []model.WebhookScope{}
	}
	if in.Conditions != nil && in.Conditions.Conditions == nil {
		in.Conditions.Conditions = []filter.Condition{}
	}
}

func (s *Store) GetWebhook(id int64) (*model.Webhook, error) {
	w, err := scanWebhook(s.db.QueryRow(webhookSelect+` WHERE id = :id`, sql.Named("id", id)))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: webhook", ErrNotFound)
		}
		return nil, fmt.Errorf("get webhook: %w", err)
	}
	scopes, err := s.webhookScopes(&id)
	if err != nil {
		return nil, err
	}
	if rows := scopes[id]; rows != nil {
		w.Scopes = rows
	}
	return w, nil
}

// ListWebhooks returns every webhook with its scope rows, oldest first.
func (s *Store) ListWebhooks() ([]*model.Webhook, error) {
	return s.listWebhooks(``)
}

// ListEnabledWebhooks is what the sender reads on each pull.
func (s *Store) ListEnabledWebhooks() ([]*model.Webhook, error) {
	return s.listWebhooks(` WHERE enabled = 1`)
}

func (s *Store) listWebhooks(where string) ([]*model.Webhook, error) {
	rows, err := s.db.Query(webhookSelect + where + ` ORDER BY id`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	webhooks := []*model.Webhook{}
	for rows.Next() {
		w, err := scanWebhook(rows)
		if err != nil {
			return nil, err
		}
		webhooks = append(webhooks, w)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	scopes, err := s.webhookScopes(nil)
	if err != nil {
		return nil, err
	}
	for _, w := range webhooks {
		if rows := scopes[w.ID]; rows != nil {
			w.Scopes = rows
		}
	}
	return webhooks, nil
}

// webhookScopes loads scope rows by webhook, for one webhook or (nil) all.
func (s *Store) webhookScopes(webhookID *int64) (map[int64][]model.WebhookScope, error) {
	rows, err := s.db.Query(`
		SELECT webhook_id, group_id, feed_id FROM webhook_scopes
		WHERE :webhook_id IS NULL OR webhook_id = :webhook_id
		ORDER BY id
	`, sql.Named("webhook_id", webhookID))
	if err != nil {
		return nil, fmt.Errorf("list webhook scopes: %w", err)
	}
	defer rows.Close()

	scopes := map[int64][]model.WebhookScope{}
	for rows.Next() {
		var id int64
		var groupID, feedID sql.NullInt64
		if err := rows.Scan(&id, &groupID, &feedID); err != nil {
			return nil, err
		}
		var sc model.WebhookScope
		if groupID.Valid {
			sc.GroupID = &groupID.Int64
		}
		if feedID.Valid {
			sc.FeedID = &feedID.Int64
		}
		scopes[id] = append(scopes[id], sc)
	}
	return scopes, rows.Err()
}

// webhookSecretName is a Go template identifier, so .secrets.<name> can
// reach every saved secret.
var webhookSecretName = regexp.MustCompile(`^[A-Za-z_][A-Za-z0-9_]*$`)

// webhookColumns checks the input and encodes its JSON columns as named
// parameters shared by insert and update.
func webhookColumns(in model.WebhookInput) ([]any, error) {
	for name := range in.Secrets {
		if !webhookSecretName.MatchString(name) {
			return nil, fmt.Errorf("%w: webhook secret name %q must be letters, digits and underscores, not starting with a digit", ErrInvalid, name)
		}
	}
	for i, sc := range in.Scopes {
		if (sc.GroupID == nil) == (sc.FeedID == nil) {
			return nil, fmt.Errorf("%w: webhook scope %d needs exactly one of group_id and feed_id", ErrInvalid, i+1)
		}
	}
	var conditions any
	if in.Conditions != nil {
		if err := filter.Validate(*in.Conditions); err != nil {
			return nil, fmt.Errorf("%w: %v", ErrInvalid, err)
		}
		b, err := json.Marshal(in.Conditions)
		if err != nil {
			return nil, err
		}
		conditions = string(b)
	}
	normalizeWebhook(&in)
	headers, err := json.Marshal(in.Headers)
	if err != nil {
		return nil, err
	}
	secrets, err := json.Marshal(in.Secrets)
	if err != nil {
		return nil, err
	}
	return []any{
		sql.Named("name", in.Name), sql.Named("enabled", boolToInt(in.Enabled)),
		sql.Named("method", in.Method), sql.Named("url", in.URL),
		sql.Named("content_type", in.ContentType), sql.Named("headers", string(headers)),
		sql.Named("body", in.Body), sql.Named("secrets", string(secrets)),
		sql.Named("signing_secret", in.SigningSecret),
		sql.Named("conditions", conditions), sql.Named("scope_all", boolToInt(in.ScopeAll)),
		sql.Named("now", time.Now().Unix()),
	}, nil
}

func (s *Store) CreateWebhook(in model.WebhookInput) (*model.Webhook, error) {
	args, err := webhookColumns(in)
	if err != nil {
		return nil, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	var id int64
	if err := tx.QueryRow(`
		INSERT INTO webhooks (name, enabled, method, url, content_type, headers, body,
			secrets, signing_secret, conditions, scope_all, created_at, updated_at)
		VALUES (:name, :enabled, :method, :url, :content_type, :headers, :body,
			:secrets, :signing_secret, :conditions, :scope_all, :now, :now)
		RETURNING id
	`, args...).Scan(&id); err != nil {
		return nil, fmt.Errorf("create webhook: %w", err)
	}
	if err := insertWebhookScopesTx(tx, id, in.Scopes); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.GetWebhook(id)
}

// UpdateWebhook replaces the webhook's settings and its scope rows. The last
// result stays: it describes the endpoint, which an edit rarely changes.
func (s *Store) UpdateWebhook(id int64, in model.WebhookInput) (*model.Webhook, error) {
	args, err := webhookColumns(in)
	if err != nil {
		return nil, err
	}
	tx, err := s.db.Begin()
	if err != nil {
		return nil, err
	}
	defer tx.Rollback()

	result, err := tx.Exec(`
		UPDATE webhooks SET
			name = :name, enabled = :enabled, method = :method, url = :url,
			content_type = :content_type, headers = :headers, body = :body,
			secrets = :secrets, signing_secret = :signing_secret,
			conditions = :conditions, scope_all = :scope_all, updated_at = :now
		WHERE id = :id
	`, append(args, sql.Named("id", id))...)
	if err := requireWebhookRow(result, err); err != nil {
		return nil, err
	}
	if _, err := tx.Exec(`DELETE FROM webhook_scopes WHERE webhook_id = :id`, sql.Named("id", id)); err != nil {
		return nil, fmt.Errorf("clear webhook scopes: %w", err)
	}
	if err := insertWebhookScopesTx(tx, id, in.Scopes); err != nil {
		return nil, err
	}
	if err := tx.Commit(); err != nil {
		return nil, err
	}
	return s.GetWebhook(id)
}

// insertWebhookScopesTx skips repeated rows itself: a UNIQUE index can't,
// because SQLite treats the NULL half of each row as distinct.
func insertWebhookScopesTx(tx *sql.Tx, webhookID int64, scopes []model.WebhookScope) error {
	type key struct {
		group, feed int64
		isFeed      bool
	}
	seen := map[key]bool{}
	for _, sc := range scopes {
		k := key{isFeed: sc.FeedID != nil}
		if k.isFeed {
			k.feed = *sc.FeedID
		} else {
			k.group = *sc.GroupID
		}
		if seen[k] {
			continue
		}
		seen[k] = true
		_, err := tx.Exec(`INSERT INTO webhook_scopes (webhook_id, group_id, feed_id) VALUES (:webhook_id, :group_id, :feed_id)`,
			sql.Named("webhook_id", webhookID), sql.Named("group_id", sc.GroupID), sql.Named("feed_id", sc.FeedID))
		if err != nil {
			if isForeignKeyViolation(err) {
				return fmt.Errorf("%w: webhook scope folder or feed", ErrNotFound)
			}
			return fmt.Errorf("save webhook scope: %w", err)
		}
	}
	return nil
}

func (s *Store) DeleteWebhook(id int64) error {
	result, err := s.db.Exec(`DELETE FROM webhooks WHERE id = :id`, sql.Named("id", id))
	return requireWebhookRow(result, err)
}

func (s *Store) SetWebhookEnabled(id int64, enabled bool) (*model.Webhook, error) {
	result, err := s.db.Exec(`UPDATE webhooks SET enabled = :enabled, updated_at = :now WHERE id = :id`,
		sql.Named("enabled", boolToInt(enabled)), sql.Named("now", time.Now().Unix()), sql.Named("id", id))
	if err := requireWebhookRow(result, err); err != nil {
		return nil, err
	}
	return s.GetWebhook(id)
}

// RecordWebhookResult stores the latest send's outcome. It leaves updated_at
// alone, which tracks edits only. ErrNotFound means the webhook was deleted
// while the send ran.
func (s *Store) RecordWebhookResult(id int64, r model.WebhookResult) error {
	result, err := s.db.Exec(`
		UPDATE webhooks SET last_status = :status, last_error = :error, last_at = :at, last_duration_ms = :duration
		WHERE id = :id
	`, sql.Named("status", r.StatusCode), sql.Named("error", r.Error), sql.Named("at", r.At),
		sql.Named("duration", r.DurationMs), sql.Named("id", id))
	return requireWebhookRow(result, err)
}

func requireWebhookRow(result sql.Result, err error) error {
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return fmt.Errorf("%w: webhook", ErrNotFound)
	}
	return nil
}

// MaxFeedItemID returns the feed's highest item id, and false when the feed
// has no items. A pull reads it before inserting, so the items above it are
// exactly the ones that pull added.
func (s *Store) MaxFeedItemID(feedID int64) (int64, bool, error) {
	var id sql.NullInt64
	if err := s.db.QueryRow(`SELECT MAX(id) FROM items WHERE feed_id = :feed_id`,
		sql.Named("feed_id", feedID)).Scan(&id); err != nil {
		return 0, false, fmt.Errorf("max feed item id: %w", err)
	}
	return id.Int64, id.Valid, nil
}

// ListFeedItemsAfter returns the feed's items with an id above afterID,
// oldest first, including filtered ones with all three filter flags set.
func (s *Store) ListFeedItemsAfter(feedID, afterID int64) ([]*model.Item, error) {
	rows, err := s.db.Query(`
		SELECT id, feed_id, guid, title, link, permalink, content, pub_date, unread,
		       filtered, filtered_group, filtered_global, created_at
		FROM items
		WHERE feed_id = :feed_id AND id > :after_id
		ORDER BY id
	`, sql.Named("feed_id", feedID), sql.Named("after_id", afterID))
	if err != nil {
		return nil, fmt.Errorf("list new feed items: %w", err)
	}
	defer rows.Close()

	items := []*model.Item{}
	for rows.Next() {
		i := &model.Item{}
		var unread, filtered, filteredGroup, filteredGlobal int
		var permalink sql.NullString
		if err := rows.Scan(&i.ID, &i.FeedID, &i.GUID, &i.Title, &i.Link, &permalink, &i.Content, &i.PubDate,
			&unread, &filtered, &filteredGroup, &filteredGlobal, &i.CreatedAt); err != nil {
			return nil, err
		}
		i.Permalink = nullStringPtr(permalink)
		i.Unread = intToBool(unread)
		i.Filtered = intToBool(filtered)
		i.FilteredGroup = intToBool(filteredGroup)
		i.FilteredGlobal = intToBool(filteredGlobal)
		items = append(items, i)
	}
	return items, rows.Err()
}
