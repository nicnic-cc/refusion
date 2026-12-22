package store

import (
	"database/sql"
	"errors"
	"fmt"
	"strings"

	"github.com/0x2E/fusion/internal/model"
)

// ListBookmarksParams specifies filtering and pagination for bookmark queries.
//
// Pointer fields (FeedID, GroupID) are optional filters - nil means "no filter".
// BeforeCreatedAt/BeforeID form an optional cursor: when both are non-nil, only
// bookmarks ordered before that (created_at, id) position are returned
// (nil = first page). Limit = 0 means no limit.
type ListBookmarksParams struct {
	FeedID          *int64
	GroupID         *int64
	Limit           int
	BeforeCreatedAt *int64
	BeforeID        *int64
}

const bookmarkSelectColumns = `b.id, b.item_id, COALESCE(b.link, '') AS link,
	b.title, b.content, b.pub_date, b.feed_name, b.feed_id, b.created_at,
	COALESCE(i.unread, 0) AS unread, i.permalink`

func scanBookmark(row rowScanner) (*model.Bookmark, error) {
	b := &model.Bookmark{}
	var unread int
	var permalink sql.NullString
	if err := row.Scan(&b.ID, &b.ItemID, &b.Link, &b.Title, &b.Content, &b.PubDate, &b.FeedName, &b.FeedID, &b.CreatedAt, &unread, &permalink); err != nil {
		return nil, err
	}
	b.Unread = intToBool(unread)
	b.Permalink = nullStringPtr(permalink)
	return b, nil
}

func (s *Store) ListBookmarks(params ListBookmarksParams) ([]*model.Bookmark, error) {
	query := `
		SELECT ` + bookmarkSelectColumns + `
		FROM bookmarks b
	`
	args := []any{}

	// Join feeds table only when filtering by GroupID.
	if params.GroupID != nil {
		query += ` INNER JOIN feeds ON feeds.id = b.feed_id`
	}
	// Unread state and permalink come from the linked item; orphaned bookmarks
	// read as 0 / NULL.
	query += ` LEFT JOIN items i ON i.id = b.item_id`

	query += ` WHERE 1=1`

	if params.FeedID != nil {
		query += ` AND b.feed_id = :feed_id`
		args = append(args, sql.Named("feed_id", *params.FeedID))
	}
	if params.GroupID != nil {
		query += ` AND feeds.group_id = :group_id`
		args = append(args, sql.Named("group_id", *params.GroupID))
	}

	// Cursor pagination: skip bookmarks at or before the cursor position, matching
	// the ORDER BY (created_at DESC, id DESC) tie-break semantics.
	if params.BeforeCreatedAt != nil && params.BeforeID != nil {
		query += ` AND (b.created_at < :before_created_at OR (b.created_at = :before_created_at AND b.id < :before_id))`
		args = append(args, sql.Named("before_created_at", *params.BeforeCreatedAt), sql.Named("before_id", *params.BeforeID))
	}

	query += ` ORDER BY b.created_at DESC, b.id DESC`

	if params.Limit > 0 {
		query += ` LIMIT :limit`
		args = append(args, sql.Named("limit", params.Limit))
	}

	rows, err := s.db.Query(query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	bookmarks := []*model.Bookmark{}
	for rows.Next() {
		b, err := scanBookmark(rows)
		if err != nil {
			return nil, err
		}
		bookmarks = append(bookmarks, b)
	}
	return bookmarks, rows.Err()
}

func (s *Store) GetBookmark(id int64) (*model.Bookmark, error) {
	b, err := scanBookmark(s.db.QueryRow(`
		SELECT `+bookmarkSelectColumns+`
		FROM bookmarks b
		LEFT JOIN items i ON i.id = b.item_id
		WHERE b.id = :id
	`, sql.Named("id", id)))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: bookmark", ErrNotFound)
		}
		return nil, fmt.Errorf("get bookmark: %w", err)
	}
	return b, nil
}

// FindBookmarkForItem looks up the bookmark that represents an item under the
// bookmark identity rule: a matching item_id, or an equal non-empty link. A
// nil itemID searches by link only, and an empty link never matches by link.
func (s *Store) FindBookmarkForItem(itemID *int64, link string) (*model.Bookmark, error) {
	if itemID == nil && link == "" {
		return nil, fmt.Errorf("%w: bookmark", ErrNotFound)
	}

	clauses := []string{}
	args := []any{}
	if itemID != nil {
		clauses = append(clauses, "b.item_id = :item_id")
		args = append(args, sql.Named("item_id", *itemID))
	}
	if link != "" {
		clauses = append(clauses, "b.link = :link")
		args = append(args, sql.Named("link", link))
	}

	b, err := scanBookmark(s.db.QueryRow(`
		SELECT `+bookmarkSelectColumns+`
		FROM bookmarks b
		LEFT JOIN items i ON i.id = b.item_id
		WHERE `+strings.Join(clauses, " OR ")+`
		ORDER BY b.id
		LIMIT 1
	`, args...))
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, fmt.Errorf("%w: bookmark", ErrNotFound)
		}
		return nil, fmt.Errorf("find bookmark: %w", err)
	}
	return b, nil
}

// CreateBookmark keeps linkless articles distinct while repeated saves of the
// same item remain idempotent.
func (s *Store) CreateBookmark(itemID *int64, feedID *int64, link, title, content string, pubDate int64, feedName string) (*model.Bookmark, error) {
	result, err := s.db.Exec(`
		INSERT INTO bookmarks (item_id, feed_id, link, title, content, pub_date, feed_name)
		SELECT :item_id, :feed_id, NULLIF(:link, ''), :title, :content, :pub_date, :feed_name
		WHERE NOT EXISTS (SELECT 1 FROM bookmarks WHERE item_id = :item_id)
	`, sql.Named("item_id", itemID), sql.Named("feed_id", feedID), sql.Named("link", link),
		sql.Named("title", title), sql.Named("content", content), sql.Named("pub_date", pubDate),
		sql.Named("feed_name", feedName))
	if err != nil {
		if isUniqueViolation(err) {
			return nil, fmt.Errorf("%w: bookmark already exists", ErrConflict)
		}
		return nil, err
	}
	inserted, err := result.RowsAffected()
	if err != nil {
		return nil, err
	}
	if inserted == 0 {
		return s.FindBookmarkForItem(itemID, "")
	}

	id, err := result.LastInsertId()
	if err != nil {
		return nil, err
	}

	return s.GetBookmark(id)
}

func (s *Store) DeleteBookmark(id int64) error {
	result, err := s.db.Exec(`DELETE FROM bookmarks WHERE id = :id`, sql.Named("id", id))
	if err != nil {
		return err
	}
	rows, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if rows == 0 {
		return fmt.Errorf("%w: bookmark", ErrNotFound)
	}
	return nil
}

// DeleteBookmarkForItem removes every bookmark that belongs to the item under
// the identity rule, so unstarring either of two same-link items clears the
// shared bookmark while an empty link only matches by item_id.
func (s *Store) DeleteBookmarkForItem(itemID int64, link string) error {
	if link == "" {
		_, err := s.db.Exec(`DELETE FROM bookmarks WHERE item_id = :item_id`, sql.Named("item_id", itemID))
		return err
	}
	_, err := s.db.Exec(`
		DELETE FROM bookmarks
		WHERE item_id = :item_id OR link = :link
	`, sql.Named("item_id", itemID), sql.Named("link", link))
	return err
}

func (s *Store) UpdateBookmarkItemIDByLink(itemID int64, link string) error {
	if link == "" {
		return nil
	}
	_, err := s.db.Exec(`
		UPDATE bookmarks
		SET item_id = :item_id
		WHERE link = :link
	`, sql.Named("item_id", itemID), sql.Named("link", link))
	return err
}

func (s *Store) BookmarkExists(link string) (bool, error) {
	var exists bool
	err := s.db.QueryRow(`SELECT EXISTS(SELECT 1 FROM bookmarks WHERE link = :link)`, sql.Named("link", link)).Scan(&exists)
	return exists, err
}

func (s *Store) CountBookmarks(params ListBookmarksParams) (int, error) {
	query := `SELECT COUNT(*) FROM bookmarks b`
	args := []any{}

	if params.GroupID != nil {
		query += ` INNER JOIN feeds ON feeds.id = b.feed_id`
	}

	query += ` WHERE 1=1`

	if params.FeedID != nil {
		query += ` AND b.feed_id = :feed_id`
		args = append(args, sql.Named("feed_id", *params.FeedID))
	}
	if params.GroupID != nil {
		query += ` AND feeds.group_id = :group_id`
		args = append(args, sql.Named("group_id", *params.GroupID))
	}

	var count int
	err := s.db.QueryRow(query, args...).Scan(&count)
	return count, err
}

func (s *Store) ListSavedItemIDs() ([]int64, error) {
	rows, err := s.db.Query(`
		SELECT item_id
		FROM bookmarks
		WHERE item_id IS NOT NULL
		ORDER BY item_id
	`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	ids := []int64{}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		ids = append(ids, id)
	}

	return ids, rows.Err()
}
