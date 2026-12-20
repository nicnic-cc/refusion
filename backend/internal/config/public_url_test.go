package config

import (
	"strings"
	"testing"
)

func TestPublicURL(t *testing.T) {
	tests := []struct {
		name, raw, want string
	}{
		{name: "unset", raw: "", want: ""},
		{name: "trailing slash dropped", raw: " https://reader.example.org/ ", want: "https://reader.example.org"},
		{name: "path prefix kept", raw: "http://lan.example:8080/reader/", want: "http://lan.example:8080/reader"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			t.Setenv("FUSION_PASSWORD", "secret")
			t.Setenv("FUSION_PUBLIC_URL", tt.raw)

			cfg, err := Load()
			if err != nil {
				t.Fatalf("Load() failed: %v", err)
			}
			if cfg.PublicURL != tt.want {
				t.Fatalf("PublicURL = %q, want %q", cfg.PublicURL, tt.want)
			}
		})
	}
}

func TestPublicURLInvalid(t *testing.T) {
	for _, raw := range []string{
		"reader.example.org",
		"ftp://reader.example.org",
		"https://",
		"https://reader.example.org/?x=1",
		"https://user:pass@reader.example.org",
	} {
		t.Run(raw, func(t *testing.T) {
			t.Setenv("FUSION_PASSWORD", "secret")
			t.Setenv("FUSION_PUBLIC_URL", raw)

			_, err := Load()
			if err == nil || !strings.Contains(err.Error(), "FUSION_PUBLIC_URL") {
				t.Fatalf("Load() error = %v, want one naming FUSION_PUBLIC_URL", err)
			}
		})
	}
}
