package webhook

import (
	"bytes"
	"encoding/json"
	"errors"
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

// rawFunc prints a value the owner chose to leave unescaped, such as a
// server address kept in a secret and printed in the URL. What makes it raw
// is its place as the last pipe step, which addEscaper reads from the parse
// tree. A returned marker type would leak through default, or and with into
// a later step that the owner never meant to be raw.
func rawFunc(v any) string { return stringify(v) }

// rawEscFunc is appended instead of escFunc after a pipe that ends in raw.
const rawEscFunc = "_refusion_raw"

// parsePart parses one part and appends the escaper to every printing
// action, the way html/template does. Literal template text is never touched,
// so the owner can write JSON punctuation or a URL's own `?` and `&`.
func parsePart(name, src string, esc func(string) string, secrets map[string]bool) (*template.Template, error) {
	funcs := template.FuncMap{
		escFunc:    func(args ...any) string { return esc(stringify(args...)) },
		rawEscFunc: func(args ...any) string { return stringify(args...) },
	}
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
		if err := (secretCheck{secrets}).node(sub.Tree.Root, false); err != nil {
			return nil, err
		}
		addEscaper(sub.Tree.Root)
	}
	return t, nil
}

// secretCheck finds reads of .secrets whose name is not declared. Other
// missing keys still print nothing (missingkey=zero), but a misspelt secret
// would quietly send an empty token. A read that names no secret, such as
// range over .secrets or passing the whole map on, is refused too, because
// the check could not see which name it ends up reading.
type secretCheck struct{ declared map[string]bool }

var errSecretsByName = errors.New(`read secrets by name, as .secrets.<name> or index .secrets "<name>"`)

func (c secretCheck) name(name string) error {
	if !c.declared[name] {
		return fmt.Errorf("secret %q is not declared", name)
	}
	return nil
}

// isMap reports whether n is the whole secrets map. dot says whether dot is
// the secrets map, inside {{with .secrets}}.
func (c secretCheck) isMap(n parse.Node, dot bool) bool {
	switch n := n.(type) {
	case *parse.FieldNode:
		return !dot && len(n.Ident) == 1 && n.Ident[0] == "secrets"
	case *parse.VariableNode:
		return len(n.Ident) == 2 && n.Ident[0] == "$" && n.Ident[1] == "secrets"
	case *parse.DotNode:
		return dot
	}
	return false
}

// pipeIsMap reports whether a pipe is nothing but the secrets map.
func (c secretCheck) pipeIsMap(p *parse.PipeNode, dot bool) bool {
	return p != nil && len(p.Decl) == 0 && len(p.Cmds) == 1 &&
		len(p.Cmds[0].Args) == 1 && c.isMap(p.Cmds[0].Args[0], dot)
}

func (c secretCheck) node(n parse.Node, dot bool) error {
	switch n := n.(type) {
	case *parse.ListNode:
		if n == nil {
			return nil
		}
		for _, child := range n.Nodes {
			if err := c.node(child, dot); err != nil {
				return err
			}
		}
	case *parse.ActionNode:
		return c.node(n.Pipe, dot)
	case *parse.PipeNode:
		if n == nil {
			return nil
		}
		for _, cmd := range n.Cmds {
			if err := c.node(cmd, dot); err != nil {
				return err
			}
		}
	case *parse.CommandNode:
		args := n.Args
		if len(args) >= 2 && isIdent(args[0], "index") && c.isMap(args[1], dot) {
			key, ok := nodeAt(args, 2).(*parse.StringNode)
			if !ok {
				return errSecretsByName
			}
			if err := c.name(key.Text); err != nil {
				return err
			}
			args = args[3:]
		}
		for _, a := range args {
			if err := c.node(a, dot); err != nil {
				return err
			}
		}
	case *parse.FieldNode:
		if dot {
			return c.name(n.Ident[0])
		}
		return c.path(n.Ident)
	case *parse.VariableNode:
		if len(n.Ident) > 0 && n.Ident[0] == "$" {
			return c.path(n.Ident[1:])
		}
	case *parse.DotNode:
		if dot {
			return errSecretsByName
		}
	case *parse.ChainNode:
		if c.isMap(n.Node, dot) && len(n.Field) > 0 {
			return c.name(n.Field[0])
		}
		return c.node(n.Node, dot)
	case *parse.IfNode:
		return c.branch(n.Pipe, n.List, n.ElseList, dot, dot)
	case *parse.RangeNode:
		return c.branch(n.Pipe, n.List, n.ElseList, false, dot)
	case *parse.WithNode:
		if c.pipeIsMap(n.Pipe, dot) {
			if err := c.node(n.List, true); err != nil {
				return err
			}
			return c.node(n.ElseList, dot)
		}
		return c.branch(n.Pipe, n.List, n.ElseList, false, dot)
	case *parse.TemplateNode:
		return c.node(n.Pipe, dot)
	}
	return nil
}

// path checks a field path read from the root, such as .secrets.token.
func (c secretCheck) path(ident []string) error {
	if len(ident) == 0 || ident[0] != "secrets" {
		return nil
	}
	if len(ident) == 1 {
		return errSecretsByName
	}
	return c.name(ident[1])
}

// branch checks an if, range or with. listDot is whether dot is the secrets
// map inside its body, elseDot inside its else.
func (c secretCheck) branch(pipe *parse.PipeNode, list, elseList *parse.ListNode, listDot, elseDot bool) error {
	if err := c.node(pipe, elseDot); err != nil {
		return err
	}
	if err := c.node(list, listDot); err != nil {
		return err
	}
	return c.node(elseList, elseDot)
}

func isIdent(n parse.Node, name string) bool {
	id, ok := n.(*parse.IdentifierNode)
	return ok && id.Ident == name
}

func nodeAt(nodes []parse.Node, i int) parse.Node {
	if i < len(nodes) {
		return nodes[i]
	}
	return nil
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
		esc := escFunc
		if last := n.Pipe.Cmds[len(n.Pipe.Cmds)-1]; len(last.Args) > 0 && isIdent(last.Args[0], "raw") {
			esc = rawEscFunc
		}
		n.Pipe.Cmds = append(n.Pipe.Cmds, &parse.CommandNode{
			NodeType: parse.NodeCommand,
			Pos:      n.Pos,
			Args:     []parse.Node{parse.NewIdentifier(esc).SetPos(n.Pos)},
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

// escHeader drops every control byte but tab. CR and LF would add a header,
// and net/http refuses a request whose header holds any other one.
func escHeader(s string) string {
	return strings.Map(func(r rune) rune {
		if (r < 0x20 && r != '\t') || r == 0x7f {
			return -1
		}
		return r
	}, s)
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
