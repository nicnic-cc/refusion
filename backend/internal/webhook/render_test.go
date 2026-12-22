package webhook

import (
	"encoding/json"
	"errors"
	"net/url"
	"testing"
)

const nastyTitle = "Say \"hi\" & ask? now\r\nX-Injected: 1"

func nastyInput() Input {
	return Input{
		Item:      Item{ID: 42, Title: nastyTitle, Link: "https://example.com/a?b=1", PubDate: 1766275200},
		Feed:      Feed{ID: 7, Name: "Example feed", Group: "News"},
		Secrets:   map[string]string{"topic": "my topic"},
		PublicURL: "https://reader.example.com",
	}
}

func TestRenderEscaping(t *testing.T) {
	t.Run("json", func(t *testing.T) {
		req, err := Render(Template{
			Method:      "POST",
			ContentType: "application/json; charset=utf-8",
			Body:        `{"title": "{{.item.title}}", "id": {{.item.id}}, "open": "{{.item.refusion_url}}", "missing": "{{.item.nope | default "none"}}"}`,
		}, nastyInput())
		if err != nil {
			t.Fatal(err)
		}
		var got map[string]any
		if err := json.Unmarshal([]byte(req.Body), &got); err != nil {
			t.Fatalf("body is not valid JSON: %v\n%s", err, req.Body)
		}
		if got["title"] != nastyTitle {
			t.Errorf("title = %q, want %q", got["title"], nastyTitle)
		}
		if got["id"] != float64(42) {
			t.Errorf("id = %v, want 42", got["id"])
		}
		if got["open"] != "https://reader.example.com/feeds/7/all?article=42" {
			t.Errorf("open = %v", got["open"])
		}
		if got["missing"] != "none" {
			t.Errorf("missing = %v, want none", got["missing"])
		}
	})

	t.Run("url", func(t *testing.T) {
		req, err := Render(Template{
			Method:      "POST",
			URL:         "https://push.example.com/{{.secrets.topic}}?title={{.item.title}}&x=1",
			ContentType: "application/x-www-form-urlencoded",
			Body:        "title={{.item.title}}&feed={{.feed.name}}",
			Secrets:     []string{"topic"},
		}, nastyInput())
		if err != nil {
			t.Fatal(err)
		}
		u, err := url.Parse(req.URL)
		if err != nil {
			t.Fatalf("URL does not parse: %v\n%s", err, req.URL)
		}
		if u.Path != "/my topic" || u.EscapedPath() != "/my%20topic" {
			t.Errorf("path = %q (raw %q)", u.Path, u.EscapedPath())
		}
		q := u.Query()
		if q.Get("title") != nastyTitle || q.Get("x") != "1" || len(q) != 2 {
			t.Errorf("query = %v, from %s", q, req.URL)
		}
		form, err := url.ParseQuery(req.Body)
		if err != nil {
			t.Fatalf("form body does not parse: %v\n%s", err, req.Body)
		}
		if form.Get("title") != nastyTitle || form.Get("feed") != "Example feed" || len(form) != 2 {
			t.Errorf("form = %v, from %s", form, req.Body)
		}
	})

	t.Run("header", func(t *testing.T) {
		req, err := Render(Template{
			Method:  "POST",
			URL:     "https://push.example.com/",
			Headers: []Header{{Name: "Title", Value: "New: {{.item.title}}"}},
		}, nastyInput())
		if err != nil {
			t.Fatal(err)
		}
		want := "New: Say \"hi\" & ask? nowX-Injected: 1"
		if len(req.Headers) != 1 || req.Headers[0].Value != want {
			t.Errorf("headers = %q, want value %q", req.Headers, want)
		}
	})
}

// The editor marks the failing field from the error, so the part must survive.
func TestParseErrorNamesPart(t *testing.T) {
	cases := []struct {
		name   string
		tmpl   Template
		part   Part
		header string
	}{
		{"url", Template{URL: "{{.item.title"}, PartURL, ""},
		{"header", Template{Headers: []Header{{Name: "Title", Value: "{{if}}"}}}, PartHeader, "Title"},
		{"body", Template{Body: "{{nosuchfunc .item.title}}"}, PartBody, ""},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := Parse(tc.tmpl)
			var te *TemplateError
			if !errors.As(err, &te) {
				t.Fatalf("err = %v, want *TemplateError", err)
			}
			if te.Part != tc.part || te.Header != tc.header {
				t.Errorf("part = %q header = %q, want %q %q", te.Part, te.Header, tc.part, tc.header)
			}
		})
	}
}

// A server address kept in a secret would be escaped into
// https%3A%2F%2F...; raw is the owner's opt-out for such values.
func TestRenderRaw(t *testing.T) {
	in := nastyInput()
	in.Secrets["server"] = "https://ntfy.example.com"
	req, err := Render(Template{
		URL:     "{{.secrets.server | raw}}/{{.secrets.topic}}?t={{.item.title | raw | truncate 3}}",
		Secrets: []string{"server", "topic"},
	}, in)
	if err != nil {
		t.Fatal(err)
	}
	if want := "https://ntfy.example.com/my%20topic?t=Say"; req.URL != want {
		t.Errorf("URL = %q, want %q", req.URL, want)
	}
}

// A misspelt secret would otherwise send an empty token without a word.
func TestRenderUnknownSecret(t *testing.T) {
	_, err := Render(Template{
		Method:      "POST",
		URL:         "https://push.example.com/",
		ContentType: "application/json",
		Body:        `{"token": "{{.secrets.tokn}}"}`,
		Secrets:     []string{"token"},
	}, Input{Secrets: map[string]string{"token": "tk_invented"}})
	var te *TemplateError
	if !errors.As(err, &te) || te.Part != PartBody {
		t.Fatalf("err = %v, want a body *TemplateError", err)
	}
}
