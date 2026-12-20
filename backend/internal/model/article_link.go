package model

import "fmt"

// ArticleURL is the reader page that opens one article. It uses the "all"
// filter so the link still shows the article after it is read. publicURL comes
// from config.PublicURL; with none configured there is no link to give.
func ArticleURL(publicURL string, feedID, itemID int64) string {
	if publicURL == "" {
		return ""
	}
	return fmt.Sprintf("%s/feeds/%d/all?article=%d", publicURL, feedID, itemID)
}
