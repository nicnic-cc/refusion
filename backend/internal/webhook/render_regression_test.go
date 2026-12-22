package webhook

import (
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// R1: a control byte other than CR or LF must not reach a header value.
func TestR1HeaderControlBytes(t *testing.T) {
	renderAndSend := func(t *testing.T, title string) (string, error) {
		t.Helper()
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
			w.WriteHeader(http.StatusOK)
		}))
		defer srv.Close()
		req, err := Render(Template{
			Method:  "POST",
			URL:     srv.URL,
			Headers: []Header{{Name: "Title", Value: "{{.item.title}}"}},
		}, Input{Item: Item{Title: title}})
		if err != nil {
			t.Fatal(err)
		}
		if len(req.Headers) != 1 {
			t.Fatalf("headers = %q, want one", req.Headers)
		}
		httpReq, err := http.NewRequest(http.MethodPost, req.URL, nil)
		if err != nil {
			t.Fatal(err)
		}
		httpReq.Header.Set("Title", req.Headers[0].Value)
		resp, err := srv.Client().Do(httpReq)
		if err != nil {
			return req.Headers[0].Value, err
		}
		resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			t.Fatalf("status = %d, want 200", resp.StatusCode)
		}
		return req.Headers[0].Value, nil
	}

	t.Run("control: plain title round-trips", func(t *testing.T) {
		if _, err := renderAndSend(t, "plain title"); err != nil {
			t.Fatalf("round trip: %v", err)
		}
	})

	t.Run("control byte", func(t *testing.T) {
		value, err := renderAndSend(t, "a\x01b")
		for i := 0; i < len(value); i++ {
			if value[i] < 0x20 && value[i] != '\t' {
				t.Errorf("header value %q contains control byte %#x at %d", value, value[i], i)
			}
		}
		if err != nil {
			t.Errorf("request with header value %q: %v", value, err)
		}
	})
}

// R2: raw followed by default must still escape, since default is outermost.
func TestR2RawThenDefault(t *testing.T) {
	decode := func(t *testing.T, body string) string {
		t.Helper()
		if !json.Valid([]byte(body)) {
			t.Fatalf("body is not valid JSON: %s", body)
		}
		var got struct {
			T string `json:"t"`
		}
		if err := json.Unmarshal([]byte(body), &got); err != nil {
			t.Fatal(err)
		}
		return got.T
	}

	t.Run("control: default escapes", func(t *testing.T) {
		req, err := Render(Template{
			Method:      "POST",
			URL:         "https://hooks.example.com/",
			ContentType: "application/json",
			Body:        `{"t": "{{.item.title | default "x"}}"}`,
		}, Input{Item: Item{Title: `Say "hi"`}})
		if err != nil {
			t.Fatal(err)
		}
		if got := decode(t, req.Body); got != `Say "hi"` {
			t.Errorf("t = %q, want %q", got, `Say "hi"`)
		}
	})

	t.Run("raw then default", func(t *testing.T) {
		req, err := Render(Template{
			Method:      "POST",
			URL:         "https://hooks.example.com/",
			ContentType: "application/json",
			Body:        `{"t": "{{.item.title | raw | default "x"}}"}`,
		}, Input{Item: Item{Title: `Say "hi"`}})
		if err != nil {
			t.Fatal(err)
		}
		if got := decode(t, req.Body); got != `Say "hi"` {
			t.Errorf("t = %q, want %q", got, `Say "hi"`)
		}
	})
}

// R3: the undeclared-secret check must catch indirect reads of .secrets.
func TestR3UndeclaredSecretIndirect(t *testing.T) {
	cases := []struct {
		name string
		body string
	}{
		{"control: direct read", `{"t": "{{.secrets.tokn}}"}`},
		{"with", `{{with .secrets}}{{.tokn}}{{end}}`},
		{"index", `{{index .secrets "tokn"}}`},
		{"range names no secret", `{{range .secrets}}{{.}}{{end}}`},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			_, err := Parse(Template{
				Method:  "POST",
				URL:     "https://hooks.example.com/",
				Body:    tc.body,
				Secrets: []string{"token"},
			})
			var te *TemplateError
			if !errors.As(err, &te) {
				t.Fatalf("err = %v, want a *TemplateError naming the undeclared secret", err)
			}
			if tc.name == "range names no secret" {
				return
			}
			if !strings.Contains(err.Error(), "tokn") {
				t.Errorf("err = %q, want it to name tokn", err.Error())
			}
		})
	}
}

// A declared secret read through with or index still parses.
func TestR3DeclaredSecretIndirect(t *testing.T) {
	for _, body := range []string{`{{with .secrets}}{{.token}}{{end}}`, `{{index .secrets "token"}}`} {
		if _, err := Parse(Template{Method: "POST", URL: "https://hooks.example.com/", Body: body, Secrets: []string{"token"}}); err != nil {
			t.Errorf("Parse(%s) = %v, want no error", body, err)
		}
	}
}
