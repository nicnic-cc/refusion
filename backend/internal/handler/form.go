package handler

import (
	"errors"
	"net/http"

	"github.com/gin-gonic/gin"
)

const maxRequestFormBytes = 10 << 20

// Cap the body before authentication. An equal multipart memory limit keeps
// any file parts out of temporary files.
func parseRequestForm(c *gin.Context) error {
	r := c.Request
	r.Body = http.MaxBytesReader(c.Writer, r.Body, maxRequestFormBytes)
	if err := r.ParseForm(); err != nil {
		return err
	}
	if err := r.ParseMultipartForm(maxRequestFormBytes); err != nil && !errors.Is(err, http.ErrNotMultipart) {
		return err
	}
	return nil
}
