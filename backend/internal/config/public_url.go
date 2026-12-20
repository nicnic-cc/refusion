package config

import (
	"fmt"
	"net/url"
	"strings"
)

// parsePublicURL validates FUSION_PUBLIC_URL at startup, so a typo fails loudly
// instead of putting broken links into every message refusion sends. The
// result has no trailing slash, ready for joining with a path.
func parsePublicURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}

	u, err := url.Parse(trimmed)
	if err != nil {
		return "", fmt.Errorf("invalid FUSION_PUBLIC_URL: %w", err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return "", fmt.Errorf("invalid FUSION_PUBLIC_URL: must start with http:// or https://")
	}
	if u.Host == "" {
		return "", fmt.Errorf("invalid FUSION_PUBLIC_URL: missing host")
	}
	if u.RawQuery != "" || u.Fragment != "" || u.User != nil {
		return "", fmt.Errorf("invalid FUSION_PUBLIC_URL: must not contain a query, fragment or credentials")
	}

	return strings.TrimRight(u.String(), "/"), nil
}
