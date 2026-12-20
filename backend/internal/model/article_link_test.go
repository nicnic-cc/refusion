package model

import "testing"

func TestPublicURLArticleLink(t *testing.T) {
	t.Run("configured", func(t *testing.T) {
		got := ArticleURL("https://reader.example.org", 12, 3481)
		want := "https://reader.example.org/feeds/12/all?article=3481"
		if got != want {
			t.Fatalf("ArticleURL = %q, want %q", got, want)
		}
	})
	t.Run("unset", func(t *testing.T) {
		if got := ArticleURL("", 12, 3481); got != "" {
			t.Fatalf("ArticleURL = %q, want empty", got)
		}
	})
}
