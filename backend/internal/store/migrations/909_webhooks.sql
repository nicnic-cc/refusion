-- Webhooks send one request per new article in their scope.
-- Secret values (secrets, signing_secret) live in their own columns so
-- the API can drop them by column instead of picking through JSON.
-- conditions is a filter.Rule as JSON, NULL when everything in scope is sent.
-- last_* hold the latest send only: there is no history table on purpose.

CREATE TABLE webhooks (
	id               INTEGER PRIMARY KEY,
	name             TEXT NOT NULL,
	enabled          INTEGER NOT NULL DEFAULT 1,
	method           TEXT NOT NULL,
	url              TEXT NOT NULL,
	content_type     TEXT NOT NULL DEFAULT '',
	headers          TEXT NOT NULL DEFAULT '[]',
	body             TEXT NOT NULL DEFAULT '',
	secrets          TEXT NOT NULL DEFAULT '{}',
	signing_secret   TEXT NOT NULL DEFAULT '',
	conditions       TEXT,
	scope_all        INTEGER NOT NULL DEFAULT 0,
	last_status      INTEGER,
	last_error       TEXT,
	last_at          INTEGER,
	last_duration_ms INTEGER,
	created_at       INTEGER NOT NULL DEFAULT (unixepoch()),
	updated_at       INTEGER NOT NULL DEFAULT (unixepoch())
);

-- Every key cascades, so deleting a folder, feed or webhook leaves no
-- dangling scope row; a webhook whose rows all went covers no feeds.
CREATE TABLE webhook_scopes (
	id         INTEGER PRIMARY KEY,
	webhook_id INTEGER NOT NULL REFERENCES webhooks(id) ON UPDATE CASCADE ON DELETE CASCADE,
	group_id   INTEGER REFERENCES groups(id) ON UPDATE CASCADE ON DELETE CASCADE,
	feed_id    INTEGER REFERENCES feeds(id) ON UPDATE CASCADE ON DELETE CASCADE,
	CHECK ((group_id IS NULL) <> (feed_id IS NULL))
);

CREATE INDEX idx_webhook_scopes_webhook ON webhook_scopes(webhook_id);
-- Child-side indexes keep the cascade from scanning the table on each
-- folder or feed delete.
CREATE INDEX idx_webhook_scopes_group ON webhook_scopes(group_id) WHERE group_id IS NOT NULL;
CREATE INDEX idx_webhook_scopes_feed ON webhook_scopes(feed_id) WHERE feed_id IS NOT NULL;
