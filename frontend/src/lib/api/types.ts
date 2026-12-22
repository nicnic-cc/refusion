// Core data models (matching backend/internal/model/model.go)
export interface Group {
  id: number;
  name: string;
  created_at: number;
  updated_at: number;
}

// How a feed's articles open: feed text, extracted full article, or original page.
export type ArticleView = "feed" | "full" | "web";

export interface Feed {
  id: number;
  group_id: number;
  name: string;
  link: string;
  site_url?: string;
  suspended: boolean;
  proxy?: string;
  refresh_interval_seconds?: number | null;
  default_view: ArticleView;
  // Open an item's own page (item.permalink) instead of its linked page.
  open_permalink: boolean;
  created_at: number;
  updated_at: number;
  fetch_state: FeedFetchState;
  unread_count: number;
  item_count: number;
}

export interface FeedFetchState {
  etag?: string;
  last_modified?: string;
  cache_control?: string;
  expires_at: number;
  last_checked_at: number;
  next_check_at: number;
  last_http_status: number;
  retry_after_until: number;
  last_success_at: number;
  last_error_at: number;
  last_error?: string;
  consecutive_failures: number;
}

export interface Item {
  id: number;
  feed_id: number;
  guid: string;
  title: string;
  link: string;
  // The item's own page on the feed's site, when the feed provides one.
  permalink: string | null;
  content: string;
  pub_date: number;
  unread: boolean;
  filtered: boolean;
  // Hidden by the folder filter and not by the feed's own; implies filtered.
  filtered_group: boolean;
  // Hidden by the global filter alone; implies filtered.
  filtered_global: boolean;
  created_at: number;
}

export interface FullContent {
  title: string;
  content: string;
}

export interface Bookmark {
  id: number;
  item_id: number | null;
  link: string;
  title: string;
  content: string;
  pub_date: number;
  feed_name: string;
  feed_id: number | null;
  unread: boolean;
  // Live permalink of the linked item; null for orphans.
  permalink: string | null;
  created_at: number;
}

// User preferences synced via the backend. A null field means the user has
// never explicitly chosen a value; clients fall back to their own defaults.
export interface Settings {
  locale: string | null;
  article_page_size: number | null;
  theme: string | null;
  auto_mark_read: string | null;
  updated_at: number;
}

// Only the fields being changed are sent; a missing field leaves the stored
// value unchanged (indistinguishable from an explicit null on the wire).
export interface UpdateSettingsRequest {
  locale?: string;
  article_page_size?: number;
  theme?: string;
  auto_mark_read?: string;
}

// API response wrappers
export interface APIResponse<T> {
  data?: T;
  error?: string;
}

// Group and feed lists: small, fully returned in one response
export interface ListResponse<T> {
  data: T[];
  total: number;
}

// Item and bookmark lists: cursor-paginated (see .agents/notes/api-conventions.md)
export interface PaginatedListResponse<T> {
  data: T[];
  total: number;
  next_cursor: string | null;
}

// Item list: also carries the server's max item id read before the list
export interface ItemListResponse extends PaginatedListResponse<Item> {
  snapshot_id: number;
}

// Request types
export interface LoginRequest {
  password: string;
}

export interface CreateGroupRequest {
  name: string;
}

export interface UpdateGroupRequest {
  name: string;
}

export interface ReorderGroupsRequest {
  ids: number[];
}

export interface ReorderFeedsRequest {
  group_id: number;
  ids: number[];
}

export interface CreateFeedRequest {
  group_id: number;
  name: string;
  link: string;
  site_url?: string;
  proxy?: string;
  refresh_interval_seconds?: number | null;
  default_view?: ArticleView;
  open_permalink?: boolean;
}

export interface UpdateFeedRequest {
  group_id?: number;
  name?: string;
  link?: string;
  site_url?: string;
  suspended?: boolean;
  proxy?: string;
  refresh_interval_seconds?: number | null;
  default_view?: ArticleView;
  open_permalink?: boolean;
}

export interface ValidateFeedRequest {
  url: string;
  proxy?: string;
}

export interface DiscoveredFeed {
  title: string;
  link: string;
}

export interface ValidateFeedResponse {
  feeds: DiscoveredFeed[];
}

// Two mutually exclusive modes: either reference an item by id (the backend
// snapshots all fields from it and ignores everything else — preferred), or
// provide a full snapshot for bookmarks without a backing item.
export type CreateBookmarkRequest =
  | { item_id: number }
  | {
      link: string;
      title: string;
      content: string;
      feed_name: string;
      pub_date?: number;
    };

export interface MarkItemsReadRequest {
  ids: number[];
}

export interface MarkScopeReadRequest {
  max_id: number;
  feed_id?: number;
  group_id?: number;
}

export interface ListItemsParams {
  feed_id?: number;
  group_id?: number;
  unread?: boolean;
  limit?: number;
  before?: string;
  order_by?: "pub_date" | "created_at";
  // Only valid together with feed_id.
  include_filtered?: boolean;
}

export type FilterAction = "remove" | "keep";
export type FilterJoin = "and" | "or";
export type FilterTextTrigger =
  | "title"
  | "content"
  | "title_or_content"
  | "url"
  | "url_path";
export type FilterMediaTrigger =
  | "has_pictures"
  | "no_pictures"
  | "has_video"
  | "no_video";
export type FilterTrigger = FilterTextTrigger | FilterMediaTrigger;
export type FilterOperator =
  | "contains"
  | "not_contains"
  | "is"
  | "is_not"
  | "begins_with"
  | "ends_with"
  | "regex"
  | "not_regex";

// operator and value are unused by the picture and video triggers.
export interface FilterCondition {
  trigger: FilterTrigger;
  operator?: FilterOperator;
  value?: string;
}

export interface FilterRule {
  action: FilterAction;
  join: FilterJoin;
  whole_words: boolean;
  conditions: FilterCondition[];
}

export interface FeedFilter extends FilterRule {
  feed_id: number;
  enabled: boolean;
  updated_at: number;
}

// GET /feed-css lists these. PUT /feeds/:id/css answers one, or 204 (and
// deletes) when the css is empty or whitespace. Max 32 KiB.
export interface FeedWebCSS {
  feed_id: number;
  css: string;
  updated_at: number;
}

// GET /filters/hidden-counts, keyed by feed id; only feeds hiding something.
// feed: hidden by the feed's own filter; group: by the folder filter and not
// the feed's own; global: by the global filter alone. Together: all hidden.
export interface HiddenCounts {
  feed: number;
  group: number;
  global: number;
}

// PUT /feeds/:id/filter; enabled defaults to true.
export interface SaveFeedFilterRequest extends FilterRule {
  enabled?: boolean;
}

export interface FilterPreviewItem {
  id: number;
  title: string;
  pub_date: number;
  hidden: boolean;
  // Already hidden by the saved global filter.
  global_hidden: boolean;
}

export interface FilterPreview {
  checked: number;
  hidden: number;
  // Articles the saved global filter hides, apart from the draft's `hidden`.
  global_hidden: number;
  items: FilterPreviewItem[];
}

// The one filter for all feeds; Remove only, so action is always "remove".
export interface GlobalFilter extends FilterRule {
  enabled: boolean;
  updated_at: number;
}

// PUT and PATCH /global-filter; hidden_total counts every article hidden by
// any filter after the re-check.
export interface GlobalFilterSaved extends GlobalFilter {
  hidden_total: number;
}

export interface GlobalPreviewItem {
  id: number;
  feed_id: number;
  feed_name: string;
  title: string;
  pub_date: number;
  hidden: boolean;
}

// Runs over the latest articles of all feeds only, so `hidden` is a sample.
export interface GlobalPreview {
  checked: number;
  hidden: number;
  items: GlobalPreviewItem[];
}

// A folder's filter: hides articles in every feed of the folder.
export interface GroupFilter extends FilterRule {
  group_id: number;
  enabled: boolean;
  updated_at: number;
}

// PUT, PATCH and DELETE /groups/:id/filter; hidden_total counts every article
// hidden by any filter in the folder's feeds. DELETE answers only the count.
export interface GroupFilterSaved extends Partial<GroupFilter> {
  hidden_total: number;
}

export interface ListBookmarksParams {
  feed_id?: number;
  group_id?: number;
  limit?: number;
  before?: string;
}

export interface BatchCreateFeedsRequest {
  feeds: Array<{
    group_id: number;
    name: string;
    link: string;
    site_url?: string;
  }>;
}

export interface SearchFeed {
  id: number;
  name: string;
  link: string;
  site_url: string;
}

export interface TextPart {
  text: string;
  hit: boolean;
}

export interface SearchItem {
  id: number;
  feed_id: number;
  title: string;
  title_parts: TextPart[];
  excerpt_parts: TextPart[];
  pub_date: number;
}

export interface SearchResponse {
  feeds: SearchFeed[];
  items: SearchItem[];
}

export interface BatchCreateFeedsResponse {
  created: number;
  failed: number;
  // Links already subscribed; not counted in failed.
  duplicates: number;
  // Always present on the wire; null when every feed was created.
  errors: string[] | null;
}

export interface AppInfoResponse {
  pull_interval: number;
  allowed_refresh_intervals: number[];
  // Stable notice codes for configuration warnings; copy lives in the frontend.
  notices: string[];
}

// Auth
export interface AuthMethodsResponse {
  password: boolean;
  oidc: boolean;
}

// OIDC
export interface OIDCLoginResponse {
  auth_url: string;
}

// Webhooks (fork). Saved header values, secret values and the signing
// secret never come back: responses only mark them as set.
export type WebhookMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

// Exactly one of the two ids is set.
export interface WebhookScope {
  group_id?: number;
  feed_id?: number;
}

// status_code is 0 when no response came back (network error, timeout).
export interface WebhookResult {
  status_code: number;
  error: string;
  at: number;
  duration_ms: number;
}

export interface WebhookHeaderView {
  name: string;
  value_set: boolean;
}

export interface Webhook {
  id: number;
  name: string;
  enabled: boolean;
  method: WebhookMethod;
  url: string;
  content_type: string;
  headers: WebhookHeaderView[];
  body: string;
  // Names of the secrets that hold a saved value.
  secrets_set: string[];
  signing_secret_set: boolean;
  // null sends every new article in scope.
  conditions: FilterRule | null;
  scope_all: boolean;
  scopes: WebhookScope[];
  // null until the first send ends.
  last_result: WebhookResult | null;
  created_at: number;
  updated_at: number;
}

// null keeps the saved value of the same header; a header left out of the
// list is removed.
export interface WebhookHeaderDraft {
  name: string;
  value: string | null;
}

// Body of create, update, preview and test. `id` names the saved webhook
// whose secrets fill the null values (preview and test of an edited webhook,
// create for a duplicate); update takes it from the path. In secrets null
// keeps the saved value, a missing name removes it, and "" is refused on
// save. Templates read
// each one as `.secrets.<name>`.
// signing_secret: null or absent keeps, "" removes. enabled: absent keeps
// the saved value, or true on create.
export interface WebhookDraft {
  id?: number;
  name: string;
  enabled?: boolean;
  method: WebhookMethod;
  url: string;
  content_type: string;
  headers: WebhookHeaderDraft[];
  body: string;
  secrets: Record<string, string | null>;
  signing_secret?: string | null;
  // null or an empty condition list sends every new article in scope.
  conditions: FilterRule | null;
  scope_all: boolean;
  scopes: WebhookScope[];
}

export interface WebhookTemplateError {
  part: "url" | "header" | "body";
  // Set when part is "header".
  header?: string;
  message: string;
}

export interface WebhookPreviewItem {
  id: number;
  title: string;
  feed_id: number;
  feed_name: string;
}

// Secret values are shown as "••••••".
export interface WebhookRenderedRequest {
  method: string;
  url: string;
  headers: Array<{ name: string; value: string }>;
  content_type: string;
  body: string;
}

// item is null when the scope has no article (rendered with empty article
// values); request is null when errors is not empty.
// A key templates can read, such as ".item.title", with its value for the
// preview article. Secret values are "••••••".
export interface WebhookTemplateValue {
  key: string;
  value: string;
}

// values is sent even when errors is not empty.
export interface WebhookPreview {
  item: WebhookPreviewItem | null;
  request: WebhookRenderedRequest | null;
  errors: WebhookTemplateError[];
  values: WebhookTemplateValue[];
}

// status_code is 0 and error set when no response came back.
export interface WebhookTestResult {
  status_code: number;
  duration_ms: number;
  // Start of the response body, at most 500 characters.
  response: string;
  error: string;
}
