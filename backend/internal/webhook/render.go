package webhook

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"mime"
	"net/url"
	"slices"
	"strings"
	"text/template"
	"text/template/parse"
	"time"

	"github.com/0x2E/fusion/internal/model"
)

// EventNewItem is the only event webhooks send; templates see it as .event.
const EventNewItem = "new_item"

// Template is a webhook's owner-written request. URL, header values and Body
// are Go text/template sources. Method, header names and ContentType are
// plain, because they pick how the rest is escaped and sent.
type Template struct {
	Method      string
	URL         string
	Headers     []Header
	ContentType string
	Body        string
	// Secrets are the declared secret names. A template that reads any other
	// .secrets.<name> fails to parse, so a typo is caught at save time
	// instead of sending an empty token.
	Secrets []string
}

type Header struct {
	Name  string
	Value string
}

// Item and Feed are plain inputs so the renderer stays independent of how
// articles and webhooks are stored.
type Item struct {
	ID      int64
	Title   string
	Link    string
	Excerpt string
	// PubDate is a unix time in seconds, 0 when unknown.
	PubDate int64
}

type Feed struct {
	ID    int64
	Name  string
	Link  string
	Group string
}

type Input struct {
	Item Item
	Feed Feed
	// Secrets maps each declared secret name to its value.
	Secrets map[string]string
	// PublicURL is config.PublicURL; empty leaves .item.refusion_url empty.
	PublicURL string
}

// Request is what gets sent, and what the preview shows. ContentType is kept
// apart from Headers so the sender sets it the same way for every webhook.
type Request struct {
	Method      string
	URL         string
	Headers     []Header
	ContentType string
	Body        string
}

// Part names which template failed, so the editor can mark that field.
type Part string

const (
	PartURL    Part = "url"
	PartHeader Part = "header"
	PartBody   Part = "body"
)

// TemplateError is returned for both parse and execution failures.
type TemplateError struct {
	Part Part
	// Header is the header name when Part is PartHeader.
	Header string
	Err    error
}

func (e *TemplateError) Error() string {
	switch e.Part {
	case PartURL:
		return "URL template: " + e.Err.Error()
	case PartHeader:
		return fmt.Sprintf("header %q template: %s", e.Header, e.Err.Error())
	default:
		return "body template: " + e.Err.Error()
	}
}

func (e *TemplateError) Unwrap() error { return e.Err }

// Compiled is a parsed Template, safe to reuse across articles and
// goroutines.
type Compiled struct {
	method      string
	contentType string
	url         *template.Template
	headerNames []string
	headers     []*template.Template
	body        *template.Template
}

// Parse checks every template and adds its escaper, so a save can be
// rejected before anything is queued.
func Parse(t Template) (*Compiled, error) {
	c := &Compiled{method: t.Method, contentType: t.ContentType}
	declared := make(map[string]bool, len(t.Secrets))
	for _, name := range t.Secrets {
		declared[name] = true
	}

	var err error
	if c.url, err = parsePart(string(PartURL), t.URL, escURL, declared); err != nil {
		return nil, &TemplateError{Part: PartURL, Err: err}
	}
	for _, h := range t.Headers {
		ht, err := parsePart("header "+h.Name, h.Value, escHeader, declared)
		if err != nil {
			return nil, &TemplateError{Part: PartHeader, Header: h.Name, Err: err}
		}
		c.headerNames = append(c.headerNames, h.Name)
		c.headers = append(c.headers, ht)
	}
	if c.body, err = parsePart(string(PartBody), t.Body, bodyEscaper(t.ContentType), declared); err != nil {
		return nil, &TemplateError{Part: PartBody, Err: err}
	}
	return c, nil
}

// Render parses and executes in one step, for the preview.
func Render(t Template, in Input) (Request, error) {
	c, err := Parse(t)
	if err != nil {
		return Request{}, err
	}
	return c.Render(in)
}

func (c *Compiled) Render(in Input) (Request, error) {
	data := templateData(in)
	req := Request{Method: c.method, ContentType: c.contentType}

	var err error
	if req.URL, err = execute(c.url, data); err != nil {
		return Request{}, &TemplateError{Part: PartURL, Err: err}
	}
	for i, ht := range c.headers {
		v, err := execute(ht, data)
		if err != nil {
			return Request{}, &TemplateError{Part: PartHeader, Header: c.headerNames[i], Err: err}
		}
		req.Headers = append(req.Headers, Header{Name: c.headerNames[i], Value: v})
	}
	if req.Body, err = execute(c.body, data); err != nil {
		return Request{}, &TemplateError{Part: PartBody, Err: err}
	}
	return req, nil
}

func templateData(in Input) map[string]any {
	secrets := in.Secrets
	if secrets == nil {
		secrets = map[string]string{}
	}
	return map[string]any{
		"event": EventNewItem,
		"item": map[string]any{
			"id":           in.Item.ID,
			"title":        in.Item.Title,
			"link":         in.Item.Link,
			"excerpt":      in.Item.Excerpt,
			"pub_date":     in.Item.PubDate,
			"refusion_url": model.ArticleURL(in.PublicURL, in.Feed.ID, in.Item.ID),
		},
		"feed": map[string]any{
			"id":    in.Feed.ID,
			"name":  in.Feed.Name,
			"link":  in.Feed.Link,
			"group": in.Feed.Group,
		},
		"secrets": secrets,
	}
}

// Value is one key a template can read, with what it holds for an input.
type Value struct {
	Key   string `json:"key"`
	Value string `json:"value"`
}

// Values lists every key templateData offers, built from the same data the
// renderer reads, so the editor's list can't drift from what templates see.
// Keys are sorted within each top-level group.
func Values(in Input) []Value {
	var out []Value
	var walk func(prefix string, v any)
	walk = func(prefix string, v any) {
		switch m := v.(type) {
		case map[string]any:
			for _, k := range slices.Sorted(maps.Keys(m)) {
				walk(prefix+"."+k, m[k])
			}
		case map[string]string:
			for _, k := range slices.Sorted(maps.Keys(m)) {
				walk(prefix+"."+k, m[k])
			}
		default:
			out = append(out, Value{Key: prefix, Value: stringify(v)})
		}
	}
	data := templateData(in)
	for _, group := range []string{"event", "item", "feed", "secrets"} {
		walk("."+group, data[group])
	}
	return out
}

func execute(t *template.Template, data map[string]any) (string, error) {
	var buf bytes.Buffer
	if err := t.Execute(&buf, data); err != nil {
		return "", err
	}
	return buf.String(), nil
}

// escFunc is the name the escaper gets inside a template. The leading
// underscore keeps it out of the way of names an owner would pick.
const escFunc = "_refusion_escape"

var helperFuncs = template.FuncMap{
	"date":     dateFunc,
	"truncate": truncateFunc,
	"default":  defaultFunc,
	"raw":      rawFunc,
}

// rawString marks a value the owner chose to print unescaped, such as a
// server address kept in a secret and printed in the URL. Only the
// outermost pipe step counts: a helper after raw returns a plain string,
// which is escaped again.
type rawString string

func rawFunc(v any) rawString { return rawString(stringify(v)) }

// parsePart parses one part and appends the escaper to every printing
// action, the way html/template does. Literal template text is never touched,
// so the owner can write JSON punctuation or a URL's own `?` and `&`.
func parsePart(name, src string, esc func(string) string, secrets map[string]bool) (*template.Template, error) {
	funcs := template.FuncMap{escFunc: func(args ...any) string {
		if len(args) == 1 {
			if r, ok := args[0].(rawString); ok {
				return string(r)
			}
		}
		return esc(stringify(args...))
	}}
	t, err := template.New(name).
		Option("missingkey=zero").
		Funcs(helperFuncs).
		Funcs(funcs).
		Parse(src)
	if err != nil {
		return nil, err
	}
	// Defined sub-templates render into the same part, so they get the
	// same escaper.
	for _, sub := range t.Templates() {
		if sub.Tree == nil {
			continue
		}
		if name := undeclaredSecret(sub.Tree.Root, secrets); name != "" {
			return nil, fmt.Errorf("secret %q is not declared", name)
		}
		addEscaper(sub.Tree.Root)
	}
	return t, nil
}

// undeclaredSecret returns the first .secrets.<name> in the tree whose name
// is not declared. Other missing keys still print nothing (missingkey=zero),
// but a misspelt secret would quietly send an empty token.
func undeclaredSecret(n parse.Node, secrets map[string]bool) string {
	check := func(ident []string) string {
		if len(ident) >= 2 && ident[0] == "secrets" && !secrets[ident[1]] {
			return ident[1]
		}
		return ""
	}
	switch n := n.(type) {
	case *parse.ListNode:
		if n == nil {
			return ""
		}
		for _, c := range n.Nodes {
			if name := undeclaredSecret(c, secrets); name != "" {
				return name
			}
		}
	case *parse.ActionNode:
		return undeclaredSecret(n.Pipe, secrets)
	case *parse.PipeNode:
		if n == nil {
			return ""
		}
		for _, c := range n.Cmds {
			if name := undeclaredSecret(c, secrets); name != "" {
				return name
			}
		}
	case *parse.CommandNode:
		for _, a := range n.Args {
			if name := undeclaredSecret(a, secrets); name != "" {
				return name
			}
		}
	case *parse.FieldNode:
		return check(n.Ident)
	case *parse.VariableNode:
		// $.secrets.<name> reaches the same map from inside with or range.
		if len(n.Ident) > 0 && n.Ident[0] == "$" {
			return check(n.Ident[1:])
		}
	case *parse.ChainNode:
		return undeclaredSecret(n.Node, secrets)
	case *parse.IfNode:
		return firstUndeclared(secrets, n.Pipe, n.List, n.ElseList)
	case *parse.RangeNode:
		return firstUndeclared(secrets, n.Pipe, n.List, n.ElseList)
	case *parse.WithNode:
		return firstUndeclared(secrets, n.Pipe, n.List, n.ElseList)
	case *parse.TemplateNode:
		return undeclaredSecret(n.Pipe, secrets)
	}
	return ""
}

func firstUndeclared(secrets map[string]bool, pipe *parse.PipeNode, lists ...*parse.ListNode) string {
	if name := undeclaredSecret(pipe, secrets); name != "" {
		return name
	}
	for _, l := range lists {
		if name := undeclaredSecret(l, secrets); name != "" {
			return name
		}
	}
	return ""
}

func addEscaper(n parse.Node) {
	switch n := n.(type) {
	case *parse.ListNode:
		if n == nil {
			return
		}
		for _, c := range n.Nodes {
			addEscaper(c)
		}
	case *parse.ActionNode:
		// {{$x := ...}} prints nothing.
		if len(n.Pipe.Decl) > 0 {
			return
		}
		n.Pipe.Cmds = append(n.Pipe.Cmds, &parse.CommandNode{
			NodeType: parse.NodeCommand,
			Pos:      n.Pos,
			Args:     []parse.Node{parse.NewIdentifier(escFunc).SetPos(n.Pos)},
		})
	case *parse.IfNode:
		addEscaper(n.List)
		addEscaper(n.ElseList)
	case *parse.RangeNode:
		addEscaper(n.List)
		addEscaper(n.ElseList)
	case *parse.WithNode:
		addEscaper(n.List)
		addEscaper(n.ElseList)
	}
}

// stringify prints the way text/template would, except that a missing value
// prints nothing instead of "<no value>", which would otherwise land in a
// notification.
func stringify(args ...any) string {
	if len(args) == 1 {
		if args[0] == nil {
			return ""
		}
		if s, ok := args[0].(string); ok {
			return s
		}
	}
	return fmt.Sprint(args...)
}

func escURL(s string) string {
	// QueryEscape covers `&`, `?`, `/` and `#`. Its `+` for space is only
	// a space in a query, so it becomes %20 to be right in the path too. A
	// literal `+` is already %2B by then.
	return strings.ReplaceAll(url.QueryEscape(s), "+", "%20")
}

func escHeader(s string) string {
	return strings.NewReplacer("\r", "", "\n", "").Replace(s)
}

func escNone(s string) string { return s }

func escJSON(s string) string {
	var buf bytes.Buffer
	enc := json.NewEncoder(&buf)
	// Receivers show the text; \u003c for `<` would be valid but unreadable
	// in logs and the preview.
	enc.SetEscapeHTML(false)
	_ = enc.Encode(s)
	out := strings.TrimSuffix(buf.String(), "\n")
	return out[1 : len(out)-1]
}

func bodyEscaper(contentType string) func(string) string {
	mediaType, _, err := mime.ParseMediaType(contentType)
	if err != nil {
		return escNone
	}
	switch {
	case mediaType == "application/json" || strings.HasSuffix(mediaType, "+json"):
		return escJSON
	case mediaType == "application/x-www-form-urlencoded":
		return url.QueryEscape
	default:
		return escNone
	}
}

func dateFunc(layout string, unix int64) string {
	if unix == 0 {
		return ""
	}
	return time.Unix(unix, 0).UTC().Format(layout)
}

func truncateFunc(n int, v any) string {
	r := []rune(stringify(v))
	if n < 0 || len(r) <= n {
		return string(r)
	}
	return string(r[:n])
}

func defaultFunc(fallback, v any) any {
	if v == nil {
		return fallback
	}
	if s, ok := v.(string); ok && s == "" {
		return fallback
	}
	return v
}
