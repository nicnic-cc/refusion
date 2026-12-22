package webhook

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
)

// SignatureHeader carries Sign's output on every request of a webhook that
// has a signing secret.
const SignatureHeader = "X-Refusion-Signature"

// Sign returns "sha256=<hex HMAC-SHA256 of body>". It signs the exact bytes
// sent, so a receiver can check it before parsing anything.
func Sign(secret, body string) string {
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(body))
	return "sha256=" + hex.EncodeToString(mac.Sum(nil))
}
