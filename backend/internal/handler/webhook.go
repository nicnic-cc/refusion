package handler

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"mime"
	"net/http"
	"net/url"
	"slices"
	"strings"
	"sync"

	"github.com/0x2E/fusion/internal/filter"
	"github.com/0x2E/fusion/internal/model"
	"github.com/0x2E/fusion/internal/store"
	"github.com/0x2E/fusion/internal/webhook"
	"github.com/gin-gonic/gin"
	"golang.org/x/net/http/httpguts"
)

type webhookReloader interface {
	Reload() error
}

type webhookTestSender interface {
	SendOnce(ctx context.Context, send webhook.Send) webhook.TestResult
}

type webhookDeps struct {
	dispatcher   webhookReloader
	sender       webhookTestSender
	allowPrivate bool
}

// webhookDepsByHandler keeps the webhook parts outside Handler, so upstream's
// handler.go and New keep their shape.
var webhookDepsByHandler sync.Map // *Handler -> *webhookDeps

// SetWebhooks hands the handler the dispatcher to reload after each change
// and the sender for the Test button. allowPrivate is
// FUSION_ALLOW_PRIVATE_WEBHOOKS, which also unlocks webhook changes in
// anonymous mode.
func (h *Handler) SetWebhooks(dispatcher webhookReloader, sender webhookTestSender, allowPrivate bool) {
	webhookDepsByHandler.Store(h, &webhookDeps{dispatcher: dispatcher, sender: sender, allowPrivate: allowPrivate})
}

func (h *Handler) webhookDeps() *webhookDeps {
	if v, ok := webhookDepsByHandler.Load(h); ok {
		return v.(*webhookDeps)
	}
	return &webhookDeps{}
}

// secretMask replaces saved secrets in the preview.
const secretMask = "••••••"

var webhookMethods = []string{http.MethodGet, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete}

// webhookHeaderRequest: a null value keeps the saved value of the same
// header, so the browser never needs it. A header left out of the list is
// removed.
type webhookHeaderRequest struct {
	Name  string  `json:"name"`
	Value *string `json:"value"`
}

// webhookRequest is the draft that create, update, preview and test take.
// ID names the saved webhook whose secrets fill the null values: preview and
// test of an edited webhook, and create for a duplicate. Update takes the id
// from the path. In Secrets a null value keeps the saved one, and a missing
// name removes it. An empty value is refused on save. SigningSecret null
// keeps the saved one, and an empty string removes it.
type webhookRequest struct {
	ID            *int64                 `json:"id"`
	Name          string                 `json:"name"`
	Enabled       *bool                  `json:"enabled"`
	Method        string                 `json:"method"`
	URL           string                 `json:"url"`
	ContentType   string                 `json:"content_type"`
	Headers       []webhookHeaderRequest `json:"headers"`
	Body          string                 `json:"body"`
	Secrets       map[string]*string     `json:"secrets"`
	SigningSecret *string                `json:"signing_secret"`
	Conditions    *filter.Rule           `json:"conditions"`
	ScopeAll      bool                   `json:"scope_all"`
	Scopes        []model.WebhookScope   `json:"scopes"`
}

type webhookEnabledRequest struct {
	Enabled *bool `json:"enabled" binding:"required"`
}

type webhookHeaderView struct {
	Name     string `json:"name"`
	ValueSet bool   `json:"value_set"`
}

// webhookView is a webhook as the API answers it: header values, secret
// values and the signing secret are only marked as set.
type webhookView struct {
	ID               int64                `json:"id"`
	Name             string               `json:"name"`
	Enabled          bool                 `json:"enabled"`
	Method           string               `json:"method"`
	URL              string               `json:"url"`
	ContentType      string               `json:"content_type"`
	Headers          []webhookHeaderView  `json:"headers"`
	Body             string               `json:"body"`
	SecretsSet       []string             `json:"secrets_set"`
	SigningSecretSet bool                 `json:"signing_secret_set"`
	Conditions       *filter.Rule         `json:"conditions"`
	ScopeAll         bool                 `json:"scope_all"`
	Scopes           []model.WebhookScope `json:"scopes"`
	LastResult       *model.WebhookResult `json:"last_result"`
	CreatedAt        int64                `json:"created_at"`
	UpdatedAt        int64                `json:"updated_at"`
}

func newWebhookView(w *model.Webhook) webhookView {
	headers := make([]webhookHeaderView, 0, len(w.Headers))
	for _, hd := range w.Headers {
		headers = append(headers, webhookHeaderView{Name: hd.Name, ValueSet: hd.Value != ""})
	}
	secretNames := make([]string, 0, len(w.Secrets))
	for k, v := range w.Secrets {
		if v != "" {
			secretNames = append(secretNames, k)
		}
	}
	slices.Sort(secretNames)
	return webhookView{
		ID:               w.ID,
		Name:             w.Name,
		Enabled:          w.Enabled,
		Method:           w.Method,
		URL:              w.URL,
		ContentType:      w.ContentType,
		Headers:          headers,
		Body:             w.Body,
		SecretsSet:       secretNames,
		SigningSecretSet: w.SigningSecret != "",
		Conditions:       w.Conditions,
		ScopeAll:         w.ScopeAll,
		Scopes:           w.Scopes,
		LastResult:       w.LastResult,
		CreatedAt:        w.CreatedAt,
		UpdatedAt:        w.UpdatedAt,
	}
}

// resolvedWebhook is a draft with its kept secrets filled in. keptHeaders
// marks the headers whose value came from the store, which the preview
// must not show.
type resolvedWebhook struct {
	input       model.WebhookInput
	keptHeaders map[int]bool
	// fromSaved is set when the draft named a saved webhook, so its kept
	// secrets are filled in.
	fromSaved bool
}

func resolveWebhook(req webhookRequest, saved *model.Webhook) resolvedWebhook {
	in := model.WebhookInput{
		Name:        strings.TrimSpace(req.Name),
		Method:      strings.ToUpper(strings.TrimSpace(req.Method)),
		URL:         strings.TrimSpace(req.URL),
		ContentType: strings.TrimSpace(req.ContentType),
		Body:        req.Body,
		ScopeAll:    req.ScopeAll,
		Scopes:      req.Scopes,
		Conditions:  req.Conditions,
	}
	switch {
	case req.Enabled != nil:
		in.Enabled = *req.Enabled
	case saved != nil:
		in.Enabled = saved.Enabled
	default:
		in.Enabled = true
	}
	// The dispatcher reads no conditions as "send everything"; an empty rule
	// would fail filter.Validate.
	if in.Conditions != nil && len(in.Conditions.Conditions) == 0 {
		in.Conditions = nil
	}

	// Repeated header names are allowed, so the n-th kept header of a name
	// takes the n-th saved value of that name.
	savedHeaders := map[string][]string{}
	if saved != nil {
		for _, hd := range saved.Headers {
			key := http.CanonicalHeaderKey(hd.Name)
			savedHeaders[key] = append(savedHeaders[key], hd.Value)
		}
	}
	r := resolvedWebhook{keptHeaders: map[int]bool{}}
	for i, hd := range req.Headers {
		name := strings.TrimSpace(hd.Name)
		value := ""
		if hd.Value != nil {
			value = *hd.Value
		} else {
			key := http.CanonicalHeaderKey(name)
			if vals := savedHeaders[key]; len(vals) > 0 {
				value = vals[0]
				savedHeaders[key] = vals[1:]
				r.keptHeaders[i] = true
			}
		}
		in.Headers = append(in.Headers, model.WebhookHeader{Name: name, Value: value})
	}

	in.Secrets = map[string]string{}
	for k, v := range req.Secrets {
		k = strings.TrimSpace(k)
		// A name without a value stays declared, so a template that reads
		// it renders while the owner is still typing. Saving refuses it.
		switch {
		case v != nil:
			in.Secrets[k] = *v
		case saved != nil:
			in.Secrets[k] = saved.Secrets[k]
		default:
			in.Secrets[k] = ""
		}
	}

	switch {
	case req.SigningSecret != nil:
		in.SigningSecret = *req.SigningSecret
	case saved != nil:
		in.SigningSecret = saved.SigningSecret
	}

	r.input = in
	return r
}

// webhookTemplateError is one part that failed to parse or render.
type webhookTemplateError struct {
	Part webhook.Part `json:"part"`
	// Header is the header name when Part is "header".
	Header  string `json:"header,omitempty"`
	Message string `json:"message"`
}

func newWebhookTemplateError(err error) webhookTemplateError {
	var te *webhook.TemplateError
	if errors.As(err, &te) {
		return webhookTemplateError{Part: te.Part, Header: te.Header, Message: te.Err.Error()}
	}
	return webhookTemplateError{Part: webhook.PartBody, Message: err.Error()}
}

func webhookTemplate(in model.WebhookInput) webhook.Template {
	headers := make([]webhook.Header, 0, len(in.Headers))
	for _, hd := range in.Headers {
		headers = append(headers, webhook.Header{Name: hd.Name, Value: hd.Value})
	}
	return webhook.Template{
		Method:      in.Method,
		URL:         in.URL,
		Headers:     headers,
		ContentType: in.ContentType,
		Body:        in.Body,
		Secrets:     webhook.SecretNames(in.Secrets),
	}
}

// webhookTemplateErrors parses each part on its own, because webhook.Parse
// stops at the first failure and the editor marks every broken field.
func webhookTemplateErrors(in model.WebhookInput) []webhookTemplateError {
	t := webhookTemplate(in)
	parts := []webhook.Template{{URL: t.URL, Secrets: t.Secrets}}
	for _, hd := range t.Headers {
		parts = append(parts, webhook.Template{Headers: []webhook.Header{hd}, Secrets: t.Secrets})
	}
	parts = append(parts, webhook.Template{ContentType: t.ContentType, Body: t.Body, Secrets: t.Secrets})

	errs := []webhookTemplateError{}
	for _, p := range parts {
		if _, err := webhook.Parse(p); err != nil {
			errs = append(errs, newWebhookTemplateError(err))
		}
	}
	return errs
}

// validateWebhookRequestParts checks what a send needs: method, URL, header
// names, content type and the templates.
func validateWebhookRequestParts(in model.WebhookInput) error {
	if !slices.Contains(webhookMethods, in.Method) {
		return fmt.Errorf("method must be one of %s", strings.Join(webhookMethods, ", "))
	}
	if in.URL == "" {
		return errors.New("url is required")
	}
	for _, hd := range in.Headers {
		if !httpguts.ValidHeaderFieldName(hd.Name) {
			return fmt.Errorf("invalid header name %q", hd.Name)
		}
	}
	if in.ContentType != "" {
		if _, _, err := mime.ParseMediaType(in.ContentType); err != nil {
			return fmt.Errorf("invalid content type %q", in.ContentType)
		}
	}
	if errs := webhookTemplateErrors(in); len(errs) > 0 {
		e := errs[0]
		if e.Header != "" {
			return fmt.Errorf("header %q template: %s", e.Header, e.Message)
		}
		return fmt.Errorf("%s template: %s", e.Part, e.Message)
	}
	return nil
}

// validateWebhook answers 400 itself for a bad draft and reports whether
// the draft may be saved.
func (h *Handler) validateWebhook(c *gin.Context, in model.WebhookInput) bool {
	invalid := func(err error) bool {
		badRequestError(c, err.Error())
		return false
	}
	if in.Name == "" {
		return invalid(errors.New("name is required"))
	}
	if err := validateWebhookRequestParts(in); err != nil {
		return invalid(err)
	}
	for name, value := range in.Secrets {
		if value == "" {
			return invalid(fmt.Errorf("secret %q needs a value", name))
		}
	}
	if in.Conditions != nil {
		if err := filter.Validate(*in.Conditions); err != nil {
			return invalid(fmt.Errorf("conditions: %w", err))
		}
	}
	for _, sc := range in.Scopes {
		var err error
		var what string
		var id int64
		switch {
		case (sc.GroupID == nil) == (sc.FeedID == nil):
			return invalid(errors.New("each scope needs exactly one of group_id and feed_id"))
		case sc.GroupID != nil:
			what, id = "folder", *sc.GroupID
			_, err = h.store.GetGroup(id)
		default:
			what, id = "feed", *sc.FeedID
			_, err = h.store.GetFeed(id)
		}
		if errors.Is(err, store.ErrNotFound) {
			return invalid(fmt.Errorf("scope %s %d not found", what, id))
		}
		if err != nil {
			internalError(c, err, "check webhook scope")
			return false
		}
	}
	return true
}

// refuseAnonymousWebhookChange answers 403 in anonymous mode: anyone who
// reaches the API could otherwise make refusion send requests for them.
func (h *Handler) refuseAnonymousWebhookChange(c *gin.Context) bool {
	if !h.allowAnonAPI || h.webhookDeps().allowPrivate {
		return false
	}
	c.JSON(http.StatusForbidden, gin.H{"error": "webhook changes need a password or OIDC login, or FUSION_ALLOW_PRIVATE_WEBHOOKS=true"})
	return true
}

// reloadWebhooks runs after a change is saved. A failure is logged, not
// answered: the change is stored, and the next change or restart reloads.
func (h *Handler) reloadWebhooks() {
	d := h.webhookDeps().dispatcher
	if d == nil {
		return
	}
	if err := d.Reload(); err != nil {
		slog.Error("failed to reload webhooks", "error", err)
	}
}

func webhookError(c *gin.Context, err error, context string) {
	switch {
	case errors.Is(err, store.ErrNotFound):
		notFoundError(c, "webhook")
	case storeClientError(c, err):
	default:
		internalError(c, err, context)
	}
}

func (h *Handler) listWebhooks(c *gin.Context) {
	hooks, err := h.store.ListWebhooks()
	if err != nil {
		internalError(c, err, "list webhooks")
		return
	}
	views := make([]webhookView, 0, len(hooks))
	for _, w := range hooks {
		views = append(views, newWebhookView(w))
	}
	listResponse(c, views, len(views))
}

func (h *Handler) getWebhook(c *gin.Context) {
	id, ok := filterFeedID(c)
	if !ok {
		return
	}
	w, err := h.store.GetWebhook(id)
	if err != nil {
		webhookError(c, err, "get webhook")
		return
	}
	dataResponse(c, newWebhookView(w))
}

// bindWebhookDraft reads the draft and resolves it against the saved
// webhook with savedID, if any. It answers the error itself.
func (h *Handler) bindWebhookDraft(c *gin.Context, savedID *int64) (resolvedWebhook, bool) {
	var req webhookRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		badRequestError(c, "invalid request")
		return resolvedWebhook{}, false
	}
	if savedID == nil {
		savedID = req.ID
	}
	var saved *model.Webhook
	if savedID != nil {
		var err error
		if saved, err = h.store.GetWebhook(*savedID); err != nil {
			webhookError(c, err, "get webhook")
			return resolvedWebhook{}, false
		}
	}
	draft := resolveWebhook(req, saved)
	draft.fromSaved = saved != nil
	return draft, true
}

func (h *Handler) createWebhook(c *gin.Context) {
	if h.refuseAnonymousWebhookChange(c) {
		return
	}
	draft, ok := h.bindWebhookDraft(c, nil)
	if !ok {
		return
	}
	if !h.validateWebhook(c, draft.input) {
		return
	}
	w, err := h.store.CreateWebhook(draft.input)
	if err != nil {
		webhookError(c, err, "create webhook")
		return
	}
	h.reloadWebhooks()
	dataResponse(c, newWebhookView(w))
}

func (h *Handler) updateWebhook(c *gin.Context) {
	if h.refuseAnonymousWebhookChange(c) {
		return
	}
	id, ok := filterFeedID(c)
	if !ok {
		return
	}
	draft, ok := h.bindWebhookDraft(c, &id)
	if !ok {
		return
	}
	if !h.validateWebhook(c, draft.input) {
		return
	}
	w, err := h.store.UpdateWebhook(id, draft.input)
	if err != nil {
		webhookError(c, err, "update webhook")
		return
	}
	h.reloadWebhooks()
	dataResponse(c, newWebhookView(w))
}

// setWebhookEnabled stays open for disabling in anonymous mode, so the owner
// can always stop a webhook.
func (h *Handler) setWebhookEnabled(c *gin.Context) {
	id, ok := filterFeedID(c)
	if !ok {
		return
	}
	var req webhookEnabledRequest
	if err := c.ShouldBindJSON(&req); err != nil {
		badRequestError(c, "invalid request")
		return
	}
	if *req.Enabled && h.refuseAnonymousWebhookChange(c) {
		return
	}
	w, err := h.store.SetWebhookEnabled(id, *req.Enabled)
	if err != nil {
		webhookError(c, err, "switch webhook")
		return
	}
	h.reloadWebhooks()
	dataResponse(c, newWebhookView(w))
}

func (h *Handler) deleteWebhook(c *gin.Context) {
	id, ok := filterFeedID(c)
	if !ok {
		return
	}
	if err := h.store.DeleteWebhook(id); err != nil {
		webhookError(c, err, "delete webhook")
		return
	}
	h.reloadWebhooks()
	c.Status(http.StatusNoContent)
}

type webhookPreviewItem struct {
	ID       int64  `json:"id"`
	Title    string `json:"title"`
	FeedID   int64  `json:"feed_id"`
	FeedName string `json:"feed_name"`
}

type webhookRenderedHeader struct {
	Name  string `json:"name"`
	Value string `json:"value"`
}

type webhookRenderedRequest struct {
	Method      string                  `json:"method"`
	URL         string                  `json:"url"`
	Headers     []webhookRenderedHeader `json:"headers"`
	ContentType string                  `json:"content_type"`
	Body        string                  `json:"body"`
}

// webhookPreview: Item is null when the scope has no article, and the
// request is then rendered with empty article values. Request is null when
// Errors is not empty. Values lists every key templates can read, with its
// value for Item and secret values masked. It is sent even with Errors, as
// the owner needs the keys most while fixing a template.
type webhookPreview struct {
	Item    *webhookPreviewItem     `json:"item"`
	Request *webhookRenderedRequest `json:"request"`
	Errors  []webhookTemplateError  `json:"errors"`
	Values  []webhook.Value         `json:"values"`
}

// newestWebhookItem is the newest article the draft's scope covers, or nil.
func (h *Handler) newestWebhookItem(in model.WebhookInput) (*model.Item, error) {
	var queries []store.ListItemsParams
	if in.ScopeAll {
		queries = append(queries, store.ListItemsParams{})
	}
	for _, sc := range in.Scopes {
		queries = append(queries, store.ListItemsParams{FeedID: sc.FeedID, GroupID: sc.GroupID})
	}
	var newest *model.Item
	for _, q := range queries {
		q.Limit = 1
		items, err := h.store.ListItems(q)
		if err != nil {
			return nil, err
		}
		if len(items) == 0 {
			continue
		}
		it := items[0]
		if newest == nil || it.PubDate > newest.PubDate || (it.PubDate == newest.PubDate && it.ID > newest.ID) {
			newest = it
		}
	}
	return newest, nil
}

// webhookRenderInput builds the input the dispatcher would build for item,
// from the same webhook package helpers.
func (h *Handler) webhookRenderInput(in model.WebhookInput, item *model.Item) (webhook.Input, *webhookPreviewItem, error) {
	out := webhook.Input{Secrets: in.Secrets, PublicURL: h.config.PublicURL}
	if item == nil {
		return out, nil, nil
	}

	feed, err := h.store.GetFeed(item.FeedID)
	if err != nil {
		return out, nil, err
	}
	group, err := h.store.GetGroup(feed.GroupID)
	if err != nil {
		return out, nil, err
	}
	out.Feed = webhook.NewFeed(feed, group.Name)
	out.Item = webhook.NewItem(item)
	return out, &webhookPreviewItem{ID: item.ID, Title: item.Title, FeedID: feed.ID, FeedName: feed.Name}, nil
}

// renderWebhookDraft renders the draft for the newest article in its scope
// with the renderer the sender uses.
func (h *Handler) renderWebhookDraft(in model.WebhookInput) (webhook.Request, *webhookPreviewItem, error) {
	item, err := h.newestWebhookItem(in)
	if err != nil {
		return webhook.Request{}, nil, err
	}
	input, previewItem, err := h.webhookRenderInput(in, item)
	if err != nil {
		return webhook.Request{}, nil, err
	}
	req, err := webhook.Render(webhookTemplate(in), input)
	return req, previewItem, err
}

func (h *Handler) previewWebhook(c *gin.Context) {
	draft, ok := h.bindWebhookDraft(c, nil)
	if !ok {
		return
	}
	// The caller writes the template, so {{truncate 8 .secrets.token}} would
	// read a saved token piece by piece past the masker. A draft without an
	// id reads nothing saved, so the new-webhook preview stays open.
	if draft.fromSaved && h.refuseAnonymousWebhookChange(c) {
		return
	}
	newest, err := h.newestWebhookItem(draft.input)
	if err != nil {
		internalError(c, err, "preview webhook")
		return
	}
	input, item, err := h.webhookRenderInput(draft.input, newest)
	if err != nil {
		internalError(c, err, "preview webhook")
		return
	}
	out := webhookPreview{Item: item, Errors: webhookTemplateErrors(draft.input), Values: webhook.Values(input)}
	for i, v := range out.Values {
		if strings.HasPrefix(v.Key, ".secrets.") && v.Value != "" {
			out.Values[i].Value = secretMask
		}
	}
	if len(out.Errors) > 0 {
		dataResponse(c, out)
		return
	}

	req, err := webhook.Render(webhookTemplate(draft.input), input)
	var te *webhook.TemplateError
	switch {
	case errors.As(err, &te):
		out.Errors = append(out.Errors, newWebhookTemplateError(err))
		dataResponse(c, out)
		return
	case err != nil:
		internalError(c, err, "preview webhook")
		return
	}

	mask := newSecretMasker(draft.input.Secrets)
	rendered := &webhookRenderedRequest{
		Method:      req.Method,
		URL:         mask.Replace(req.URL),
		Headers:     []webhookRenderedHeader{},
		ContentType: req.ContentType,
		Body:        mask.Replace(req.Body),
	}
	for i, hd := range req.Headers {
		value := mask.Replace(hd.Value)
		if draft.keptHeaders[i] {
			value = secretMask
		}
		rendered.Headers = append(rendered.Headers, webhookRenderedHeader{Name: hd.Name, Value: value})
	}
	out.Request = rendered
	dataResponse(c, out)
}

// newSecretMasker hides secret values in the URL and body too, not only
// the headers: a receiver may want its token in the URL path or the body. It matches
// the forms the renderer's escapers produce.
func newSecretMasker(secrets map[string]string) *strings.Replacer {
	var forms []string
	for _, s := range secrets {
		if s == "" {
			continue
		}
		forms = append(forms, s, url.QueryEscape(s), strings.ReplaceAll(url.QueryEscape(s), "+", "%20"))
		if b, err := json.Marshal(s); err == nil {
			forms = append(forms, string(b[1:len(b)-1]))
		}
	}
	// Longest first, so a secret that contains another is masked whole.
	slices.SortFunc(forms, func(a, b string) int { return len(b) - len(a) })
	forms = slices.Compact(forms)
	pairs := make([]string, 0, 2*len(forms))
	for _, f := range forms {
		pairs = append(pairs, f, secretMask)
	}
	return strings.NewReplacer(pairs...)
}

func (h *Handler) testWebhook(c *gin.Context) {
	if h.refuseAnonymousWebhookChange(c) {
		return
	}
	sender := h.webhookDeps().sender
	if sender == nil {
		c.JSON(http.StatusServiceUnavailable, gin.H{"error": "webhooks are not available"})
		return
	}
	draft, ok := h.bindWebhookDraft(c, nil)
	if !ok {
		return
	}
	if err := validateWebhookRequestParts(draft.input); err != nil {
		badRequestError(c, err.Error())
		return
	}
	req, _, err := h.renderWebhookDraft(draft.input)
	var te *webhook.TemplateError
	switch {
	case errors.As(err, &te):
		badRequestError(c, te.Error())
		return
	case err != nil:
		internalError(c, err, "test webhook")
		return
	}
	dataResponse(c, sender.SendOnce(c.Request.Context(), webhook.Send{Request: req, SigningSecret: draft.input.SigningSecret}))
}
